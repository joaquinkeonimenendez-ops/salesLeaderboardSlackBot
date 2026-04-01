import test from "node:test";
import assert from "node:assert/strict";

import {
  GET,
  POST,
  getHelpText,
  normalizeLeaderboardMessageTsList,
  parseSaleCommandText
} from "../api/slack/commands.js";
import {
  handleClearSalesDataCommand,
  handleClearSalesDataCommandWithDependencies
} from "../api/slack/commands/clearsalesdata.js";
import { handleMonthlyUpdateCommand, runMonthlyUpdateForWorkspace } from "../api/slack/commands/monthlyupdate.js";
import { processSaleCommand, processSaleCommandWithDependencies } from "../api/slack/commands/sale.js";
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
    annualPremium: 12000
  });
});

test("parseSaleCommandText rejects malformed or non-numeric input", () => {
  assert.deepEqual(parseSaleCommandText("Cyber, Acme"), {
    error: "Usage: /sale product, company, annual premium"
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

test("processSaleCommand records a sale, posts announcement, and syncs leaderboard", async (t) => {
  process.env.SLACK_BOT_TOKEN = "xoxb-test";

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
    order() {
      return leaderboardBuilder;
    },
    then(resolve, reject) {
      return Promise.resolve({
        data: [{ user_id: "U123", sale_count: 4, total_annual_premium: 42000 }],
        error: null
      }).then(resolve, reject);
    }
  };

  const supabase = {
    from(tableName) {
      if (tableName === "config") {
        return configBuilder;
      }

      if (tableName === "leaderboard_all_time") {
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
  assert.deepEqual(state.rpcArgs, {
    input_workspace_id: "T123",
    input_user_id: "U123",
    input_product: "Cyber",
    input_company: "Acme",
    input_annual_premium: 12000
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

test("handleClearSalesDataCommand deletes both workspace datasets", async () => {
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
                count: tableName === "sales_data" ? 7 : 3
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

  assert.deepEqual(deletedTables.sort(), ["leaderboard_all_time", "sales_data"]);
  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /sales_data rows deleted: 7/);
  assert.match(payload.text, /leaderboard_all_time rows deleted: 3/);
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
  assert.match(body.text, /Weekly Sales Report/);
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

test("weekly and monthly admin slash commands reject unauthorized users", async () => {
  process.env.ADMIN_USER_IDS = "UADMIN";

  const weeklyResponse = await handleWeeklyUpdateCommand({
    userId: "UNAUTHORIZED",
    workspaceId: "T123"
  });
  const monthlyResponse = await handleMonthlyUpdateCommand({
    userId: "UNAUTHORIZED",
    workspaceId: "T123"
  });

  const weeklyPayload = await weeklyResponse.json();
  const monthlyPayload = await monthlyResponse.json();

  assert.equal(weeklyPayload.text, "Unauthorized slack user - see environment variables");
  assert.equal(monthlyPayload.text, "Unauthorized slack user - see environment variables");
});
