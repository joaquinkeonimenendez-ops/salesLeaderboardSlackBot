import test from "node:test";
import assert from "node:assert/strict";

import {
  GET,
  POST,
  getHelpText,
  normalizeLeaderboardMessageTsList,
  parseSaleCommandText,
  verifySlackChannelAccess
} from "../api/slack/commands.js";
import {
  handleClearSalesDataCommand,
  handleClearSalesDataCommandWithDependencies
} from "../api/slack/commands/clearsalesdata.js";
import { handleMonthlyUpdateCommand, runMonthlyUpdateForWorkspace } from "../api/slack/commands/monthlyupdate.js";
import { processSaleCommand, processSaleCommandWithDependencies } from "../api/slack/commands/sale.js";
import { handleSetSalesCommandWithDependencies } from "../api/slack/commands/setsales.js";
import { handleSetUpdatesCommandWithDependencies } from "../api/slack/commands/setupdates.js";
import { handleWeeklyUpdateCommand, runWeeklyUpdateForWorkspace } from "../api/slack/commands/weeklyupdate.js";
import { buildSignedSlackRequest, buildSlackBody } from "../test-support/helpers.js";

test("GET rejects requests to the slash command endpoint", async () => {
  const response = GET();

  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "POST");
  assert.equal(await response.text(), "Method Not Allowed");
});

test("parseSaleCommandText parses valid sales input", () => {
  assert.deepEqual(parseSaleCommandText("Cyber, Acme, 12000"), {
    product: "Cyber",
    company: "Acme",
    annualPremium: 12000,
    effectiveStartDate: null
  });
});

test("parseSaleCommandText rejects malformed or non-numeric input", () => {
  assert.deepEqual(parseSaleCommandText("Cyber, Acme"), {
    error: "Usage: /sale product, company, annual premium, effective start date (optional, MM/DD/YYYY)"
  });

  assert.deepEqual(parseSaleCommandText("Cyber, Acme, nope"), {
    error: "Annual premium must be a number. Example: /sale Cyber, Acme, 12000"
  });

  assert.deepEqual(parseSaleCommandText("Cyber, Acme, 0"), {
    error: "Annual premium must be greater than zero. Example: /sale Cyber, Acme, 12000"
  });
});

test("normalizeLeaderboardMessageTsList handles supported config formats", () => {
  assert.deepEqual(normalizeLeaderboardMessageTsList({ leaderboard_message_ts_list: ["1", "", "2"] }), ["1", "2"]);
  assert.deepEqual(normalizeLeaderboardMessageTsList({ leaderboard_message_ts_list: "[\"1\",\"2\"]" }), ["1", "2"]);
  assert.deepEqual(normalizeLeaderboardMessageTsList({ leaderboard_message_ts_list: "not-json" }), ["not-json"]);
  assert.deepEqual(normalizeLeaderboardMessageTsList({}), []);
});

test("POST returns 500 when the signing secret is missing", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  delete process.env.SLACK_SIGNING_SECRET;

  const body = buildSlackBody();
  const request = buildSignedSlackRequest(body, "unused-secret");
  const response = await POST(request);

  assert.equal(response.status, 500);
  assert.equal(await response.text(), "Server misconfiguration");
});

test("POST rejects invalid Slack signatures", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";

  const body = buildSlackBody();
  const request = new Request("https://example.test/api/slack/commands", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": "1700000000",
      "x-slack-signature": "v0=invalid"
    },
    body
  });

  const response = await POST(request);

  assert.equal(response.status, 401);
  assert.equal(await response.text(), "Unauthorized");
});

test("POST rejects unknown commands after successful verification", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";

  const body = buildSlackBody({ command: "/doesnotexist" });
  const request = buildSignedSlackRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);

  assert.equal(response.status, 404);
  assert.equal(await response.text(), "Unknown command");
});

test("POST routes a verified /help slash command", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";

  const body = buildSlackBody({ command: "/help" });
  const request = buildSignedSlackRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload, {
    response_type: "ephemeral",
    text: getHelpText()
  });
});

test("verifySlackChannelAccess posts and deletes a temporary verification message", async (t) => {
  process.env.SLACK_BOT_TOKEN = "xoxb-test";

  const fetchCalls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    fetchCalls.push({ url, init });
    const requestBody = JSON.parse(init.body);
    const responsePayload = requestBody.ts ? { ok: true } : { ok: true, ts: "456.789" };

    return new Response(JSON.stringify(responsePayload), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const result = await verifySlackChannelAccess("C123", "sales channel setup");

  assert.equal(result.error, null);
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].url, "https://slack.com/api/chat.postMessage");
  assert.equal(fetchCalls[1].url, "https://slack.com/api/chat.delete");
});

test("verifySlackChannelAccess returns a clear error when posting fails", async (t) => {
  process.env.SLACK_BOT_TOKEN = "xoxb-test";

  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    ok: false,
    error: "not_in_channel"
  }), {
    status: 200,
    headers: { "content-type": "application/json" }
  }));

  const result = await verifySlackChannelAccess("C123", "sales channel setup");

  assert.match(result.error, /Failed to verify bot access to <#C123>.\nnot_in_channel/);
});

test("processSaleCommand records a sale, posts announcement, and syncs leaderboard", async (t) => {
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-04-15T18:00:00.000Z") });

  const fetchCalls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, ts: "123.456" }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const state = {
    configSelect: null,
    leaderboardSelect: null,
    leaderboardGte: null,
    leaderboardLt: null,
    rpcArgs: null
  };

  const configBuilder = {
    select(columns) {
      state.configSelect = columns;
      return configBuilder;
    },
    eq(column, value) {
      assert.equal(column, "workspace_id");
      assert.equal(value, "T123");
      return configBuilder;
    },
    maybeSingle() {
      return Promise.resolve({
        data: {
          sales_channel_id: "C-SALES",
          leaderboard_channel_id: "C-LEADER",
          leaderboard_message_ts_list: ["111.222"],
          updates_channel_id: "C-UPDATES"
        },
        error: null
      });
    }
  };

  const leaderboardBuilder = {
    select(columns) {
      state.leaderboardSelect = columns;
      return leaderboardBuilder;
    },
    eq(column, value) {
      assert.equal(column, "workspace_id");
      assert.equal(value, "T123");
      return leaderboardBuilder;
    },
    gte(_column, value) {
      state.leaderboardGte = value;
      return leaderboardBuilder;
    },
    lt(_column, value) {
      state.leaderboardLt = value;
      return Promise.resolve({
        data: [{ user_id: "U123", annual_premium: 42000, timestamp: "2026-04-02T00:00:00.000Z" }],
        error: null
      });
    }
  };

  const supabase = {
    from(tableName) {
      if (tableName === "config") {
        return configBuilder;
      }

      if (tableName === "sales_data") {
        return leaderboardBuilder;
      }

      throw new Error(`Unexpected table ${tableName}`);
    },
    rpc(name, args) {
      assert.equal(name, "record_sale");
      state.rpcArgs = args;
      return {
        single() {
          return Promise.resolve({
            data: { sale_id: "sale-123" },
            error: null
          });
        }
      };
    }
  };

  const result = await processSaleCommandWithDependencies({
    workspaceId: "T123",
    userId: "U123",
    text: "Cyber, Acme, 12000"
  }, {
    supabase
  });

  assert.equal(state.configSelect, "leaderboard_channel_id, leaderboard_message_ts_list, sales_channel_id, updates_channel_id");
  assert.equal(state.leaderboardSelect, "user_id, annual_premium, timestamp");
  assert.equal(state.leaderboardGte, "2026-04-01T07:00:00.000Z");
  assert.equal(state.leaderboardLt, "2026-05-01T07:00:00.000Z");
  assert.deepEqual(state.rpcArgs, {
    input_workspace_id: "T123",
    input_user_id: "U123",
    input_product: "Cyber",
    input_company: "Acme",
    input_annual_premium: 12000,
    input_effective_start_date: null
  });
  assert.equal(fetchCalls.length, 2);
  assert.match(result, /Sale recorded with id sale-123\./);
});

test("processSaleCommand reports missing workspace configuration instead of throwing", async () => {
  const supabase = {
    from(tableName) {
      assert.equal(tableName, "config");
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle() {
          return Promise.resolve({
            data: null,
            error: { message: "config exploded" }
          });
        }
      };
    }
  };

  const result = await processSaleCommandWithDependencies({
    workspaceId: "T123",
    userId: "U123",
    text: "Cyber, Acme, 12000"
  }, {
    supabase
  });

  assert.equal(result, "Failed to load workspace config.\nconfig exploded");
});

test("handleClearSalesDataCommand deletes workspace sales data", async () => {
  process.env.ADMIN_USER_IDS = "UADMIN";

  const deletedTables = [];
  const supabase = {
    from(tableName) {
      return {
        delete(options) {
          assert.deepEqual(options, { count: "exact" });
          return {
            eq(column, value) {
              assert.equal(column, "workspace_id");
              assert.equal(value, "T123");
              deletedTables.push(tableName);
              return Promise.resolve({
                error: null,
                count: 7
              });
            }
          };
        }
      };
    }
  };

  const response = await handleClearSalesDataCommandWithDependencies({
    userId: "UADMIN",
    workspaceId: "T123"
  }, {
    supabase
  });
  const payload = await response.json();

  assert.deepEqual(deletedTables, ["sales_data"]);
  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /sales_data rows deleted: 7/);
});

test("processSaleCommand still reports missing Supabase configuration by default", async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SECRET_KEY;

  const result = await processSaleCommand({
    workspaceId: "T123",
    userId: "U123",
    text: "Cyber, Acme, 12000"
  });

  assert.equal(result, "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
});

test("handleClearSalesDataCommand rejects unauthorized users before any database access", async () => {
  process.env.ADMIN_USER_IDS = "UADMIN";

  const response = await handleClearSalesDataCommand({
    userId: "UNAUTHORIZED",
    workspaceId: "T123"
  });
  const payload = await response.json();

  assert.equal(payload.text, "Unauthorized slack user - see environment variables");
});

test("handleSetSalesCommand verifies channel access before saving config", async (t) => {
  process.env.ADMIN_USER_IDS = "UADMIN";
  process.env.SLACK_BOT_TOKEN = "xoxb-test";

  const fetchCalls = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    fetchCalls.push(JSON.parse(init.body));
    const requestBody = JSON.parse(init.body);
    const responsePayload = requestBody.ts ? { ok: true } : { ok: true, ts: "111.222" };

    return new Response(JSON.stringify(responsePayload), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const upserts = [];
  const supabase = {
    from(tableName) {
      assert.equal(tableName, "config");
      return {
        upsert(values, options) {
          upserts.push({ values, options });
          return {
            select() {
              return this;
            },
            single() {
              return Promise.resolve({
                data: values,
                error: null
              });
            }
          };
        }
      };
    }
  };

  const response = await handleSetSalesCommandWithDependencies({
    userId: "UADMIN",
    workspaceId: "T123",
    channelId: "C-SALES"
  }, {
    supabase
  });
  const payload = await response.json();

  assert.equal(fetchCalls.length, 2);
  assert.deepEqual(upserts, [{
    values: {
      workspace_id: "T123",
      sales_channel_id: "C-SALES"
    },
    options: {
      onConflict: "workspace_id"
    }
  }]);
  assert.equal(payload.text, "Sales channel set to <#C-SALES> for workspace T123.");
});

test("handleSetUpdatesCommand returns the channel access error and skips config writes", async (t) => {
  process.env.ADMIN_USER_IDS = "UADMIN";
  process.env.SLACK_BOT_TOKEN = "xoxb-test";

  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    ok: false,
    error: "channel_not_found"
  }), {
    status: 200,
    headers: { "content-type": "application/json" }
  }));

  let upsertCalled = false;
  const supabase = {
    from() {
      upsertCalled = true;
      throw new Error("upsert should not run when verification fails");
    }
  };

  const response = await handleSetUpdatesCommandWithDependencies({
    userId: "UADMIN",
    workspaceId: "T123",
    channelId: "C-UPDATES"
  }, {
    supabase
  });
  const payload = await response.json();

  assert.equal(upsertCalled, false);
  assert.match(payload.text, /Failed to verify bot access to <#C-UPDATES>.\nchannel_not_found/);
});

test("runWeeklyUpdateForWorkspace posts each report part to Slack", async (t) => {
  process.env.SLACK_BOT_TOKEN = "xoxb-test";

  const fetchCalls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, ts: "111.222" }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const salesBuilder = {
    select() {
      return salesBuilder;
    },
    eq() {
      return salesBuilder;
    },
    gte() {
      return salesBuilder;
    },
    lt() {
      return Promise.resolve({
        data: [
          { user_id: "U1", annual_premium: 1000 },
          { user_id: "U1", annual_premium: 2500 },
          { user_id: "U2", annual_premium: 2000 }
        ],
        error: null
      });
    }
  };

  const configBuilder = {
    select(columns) {
      assert.equal(columns, "updates_channel_id");
      return configBuilder;
    },
    eq(column, value) {
      assert.equal(column, "workspace_id");
      assert.equal(value, "T123");
      return configBuilder;
    },
    maybeSingle() {
      return Promise.resolve({
        data: { updates_channel_id: "C-UPDATES" },
        error: null
      });
    }
  };

  const supabase = {
    from(tableName) {
      if (tableName === "config") {
        return configBuilder;
      }

      if (tableName === "sales_data") {
        return salesBuilder;
      }

      throw new Error(`Unexpected table ${tableName}`);
    }
  };

  const result = await runWeeklyUpdateForWorkspace(supabase, "T123");

  assert.equal(result.ok, true);
  assert.equal(fetchCalls.length, 1);
  const body = JSON.parse(fetchCalls[0].init.body);
  assert.equal(body.channel, "C-UPDATES");
  assert.match(body.text, /:calendar: WEEKLY RESULTS/);
});

test("runMonthlyUpdateForWorkspace reports a missing updates channel cleanly", async () => {
  const supabase = {
    from(tableName) {
      assert.equal(tableName, "config");
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle() {
          return Promise.resolve({
            data: { updates_channel_id: null },
            error: null
          });
        }
      };
    }
  };

  const result = await runMonthlyUpdateForWorkspace(supabase, "T123");

  assert.deepEqual(result, {
    ok: false,
    responseText: "Updates channel not set"
  });
});

test("weekly and monthly slash commands no longer depend on ADMIN_USER_IDS", async () => {
  delete process.env.ADMIN_USER_IDS;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SECRET_KEY;

  const weeklyResponse = await handleWeeklyUpdateCommand({
    userId: "ANYUSER",
    workspaceId: "T123"
  });
  const monthlyResponse = await handleMonthlyUpdateCommand({
    userId: "ANYUSER",
    workspaceId: "T123"
  });

  const weeklyPayload = await weeklyResponse.json();
  const monthlyPayload = await monthlyResponse.json();

  assert.equal(weeklyPayload.text, "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  assert.equal(monthlyPayload.text, "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
});
