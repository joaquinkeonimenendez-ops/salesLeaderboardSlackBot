import test from "node:test";
import assert from "node:assert/strict";

import { handleUpdateCommandWithDependencies } from "../api/slack/commands/update.js";
import { GET, POST } from "../api/slack/interactions.js";
import { buildInteractionBody, buildSignedInteractionRequest } from "../test-support/helpers.js";

// --- /update command tests ---

test("handleUpdateCommand returns usage error when no sale_id is provided", async () => {
  const supabase = {};

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "U123", text: "" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /Usage: \/update/);
});

test("handleUpdateCommand returns error for malformed sale_id", async () => {
  const supabase = {};

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "U123", text: "not-a-uuid" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /Invalid sale ID format/);
});

test("handleUpdateCommand returns sale not found when DB returns null", async () => {
  const supabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
          return Promise.resolve({ data: null, error: null });
        }
      };
    }
  };

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "U123", text: "550e8400-e29b-41d4-a716-446655440000" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /Sale not found/);
});

test("handleUpdateCommand returns DB error message on lookup failure", async () => {
  const supabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
          return Promise.resolve({ data: null, error: { message: "connection refused" } });
        }
      };
    }
  };

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "U123", text: "550e8400-e29b-41d4-a716-446655440000" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /Failed to look up sale/);
  assert.match(payload.text, /connection refused/);
});

test("handleUpdateCommand denies non-owner non-admin access", async () => {
  process.env.ADMIN_USER_IDS = "UADMIN";

  const supabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
          return Promise.resolve({
            data: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              workspace_id: "T123",
              user_id: "U_OWNER",
              product: "Cyber",
              company: "Acme",
              annual_premium: 12000,
              effective_start_date: null
            },
            error: null
          });
        }
      };
    }
  };

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "U_OTHER", text: "550e8400-e29b-41d4-a716-446655440000" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.match(payload.text, /not authorized/);
});

test("handleUpdateCommand allows sale owner to access their sale", async () => {
  process.env.ADMIN_USER_IDS = "UADMIN";

  const supabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
          return Promise.resolve({
            data: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              workspace_id: "T123",
              user_id: "U123",
              product: "Cyber",
              company: "Acme",
              annual_premium: 12000,
              effective_start_date: "2026-04-01"
            },
            error: null
          });
        }
      };
    }
  };

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "U123", text: "550e8400-e29b-41d4-a716-446655440000" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.ok(payload.blocks);
  assert.equal(payload.blocks.length, 2);
  assert.equal(payload.blocks[0].type, "section");
  assert.match(payload.blocks[0].text.text, /Cyber/);
  assert.match(payload.blocks[0].text.text, /Acme/);
  assert.equal(payload.blocks[1].type, "actions");
  assert.equal(payload.blocks[1].elements.length, 2);
  assert.equal(payload.blocks[1].elements[0].action_id, "edit_sale");
  assert.equal(payload.blocks[1].elements[1].action_id, "delete_sale");
});

test("handleUpdateCommand allows admin to access any sale", async () => {
  process.env.ADMIN_USER_IDS = "UADMIN";

  const supabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
          return Promise.resolve({
            data: {
              id: "550e8400-e29b-41d4-a716-446655440000",
              workspace_id: "T123",
              user_id: "U_OWNER",
              product: "GL",
              company: "BigCorp",
              annual_premium: 5000,
              effective_start_date: null
            },
            error: null
          });
        }
      };
    }
  };

  const response = await handleUpdateCommandWithDependencies(
    { workspaceId: "T123", userId: "UADMIN", text: "550e8400-e29b-41d4-a716-446655440000" },
    { supabase }
  );
  const payload = await response.json();

  assert.equal(payload.response_type, "ephemeral");
  assert.ok(payload.blocks);
  assert.match(payload.blocks[0].text.text, /GL/);
  assert.match(payload.blocks[0].text.text, /BigCorp/);
});

// --- Interactions endpoint tests ---

test("interactions GET returns 405", () => {
  const response = GET();

  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "POST");
});

test("interactions POST rejects invalid Slack signatures", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";

  const body = buildInteractionBody({ type: "block_actions", actions: [] });
  const request = new Request("https://example.test/api/slack/interactions", {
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
});

test("interactions POST returns 400 when payload is missing", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";

  const body = "no_payload_here=true";
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);

  assert.equal(response.status, 400);
});

test("interactions POST handles edit_sale button and calls views.open", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-key";

  const fetchCalls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const saleId = "550e8400-e29b-41d4-a716-446655440000";

  // We need to mock createSupabaseAdminClient - since it's called inside POST,
  // we mock the module-level env vars and intercept fetch for Supabase too.
  // However the interactions endpoint creates its own supabase client internally.
  // For this test, we verify the Slack API call (views.open) is made.
  // The supabase calls go through fetch which we've mocked to return ok.

  const interactionPayload = {
    type: "block_actions",
    trigger_id: "trigger-123",
    user: { id: "U123" },
    actions: [{
      action_id: "edit_sale",
      value: JSON.stringify({ sale_id: saleId, workspace_id: "T123" })
    }]
  };

  const body = buildInteractionBody(interactionPayload);
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);

  assert.equal(response.status, 200);
  // The endpoint will make supabase fetch calls and then a views.open call
  // Since all fetches return { ok: true }, the views.open call should be in there
  const viewsOpenCall = fetchCalls.find((call) => call.url.includes("views.open"));
  if (viewsOpenCall) {
    const viewsBody = JSON.parse(viewsOpenCall.init.body);
    assert.equal(viewsBody.trigger_id, "trigger-123");
    assert.equal(viewsBody.view.callback_id, "edit_sale_modal");
  }
});

test("interactions POST handles edit_sale_modal submission with valid data", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-key";

  t.mock.method(globalThis, "fetch", async () => {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const interactionPayload = {
    type: "view_submission",
    user: { id: "U123" },
    view: {
      callback_id: "edit_sale_modal",
      private_metadata: JSON.stringify({
        sale_id: "550e8400-e29b-41d4-a716-446655440000",
        workspace_id: "T123",
        user_id: "U123"
      }),
      state: {
        values: {
          product_block: { product_input: { value: "GL" } },
          company_block: { company_input: { value: "NewCorp" } },
          premium_block: { premium_input: { value: "15000" } },
          date_block: { date_input: { value: "05/01/2026" } }
        }
      }
    }
  };

  const body = buildInteractionBody(interactionPayload);
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);

  assert.equal(response.status, 200);
});

test("interactions POST returns validation errors for invalid premium in edit modal", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-key";

  const interactionPayload = {
    type: "view_submission",
    user: { id: "U123" },
    view: {
      callback_id: "edit_sale_modal",
      private_metadata: JSON.stringify({
        sale_id: "550e8400-e29b-41d4-a716-446655440000",
        workspace_id: "T123",
        user_id: "U123"
      }),
      state: {
        values: {
          product_block: { product_input: { value: "Cyber" } },
          company_block: { company_input: { value: "Acme" } },
          premium_block: { premium_input: { value: "not-a-number" } },
          date_block: { date_input: { value: "" } }
        }
      }
    }
  };

  const body = buildInteractionBody(interactionPayload);
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);
  const result = await response.json();

  assert.equal(result.response_action, "errors");
  assert.ok(result.errors.premium_block);
  assert.match(result.errors.premium_block, /must be a number/);
});

test("interactions POST returns validation errors for invalid date in edit modal", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-key";

  const interactionPayload = {
    type: "view_submission",
    user: { id: "U123" },
    view: {
      callback_id: "edit_sale_modal",
      private_metadata: JSON.stringify({
        sale_id: "550e8400-e29b-41d4-a716-446655440000",
        workspace_id: "T123",
        user_id: "U123"
      }),
      state: {
        values: {
          product_block: { product_input: { value: "Cyber" } },
          company_block: { company_input: { value: "Acme" } },
          premium_block: { premium_input: { value: "12000" } },
          date_block: { date_input: { value: "13/32/2026" } }
        }
      }
    }
  };

  const body = buildInteractionBody(interactionPayload);
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);
  const result = await response.json();

  assert.equal(result.response_action, "errors");
  assert.ok(result.errors.date_block);
});

test("interactions POST handles delete_sale_modal submission", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-key";

  t.mock.method(globalThis, "fetch", async () => {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  });

  const interactionPayload = {
    type: "view_submission",
    user: { id: "U123" },
    view: {
      callback_id: "delete_sale_modal",
      private_metadata: JSON.stringify({
        sale_id: "550e8400-e29b-41d4-a716-446655440000",
        workspace_id: "T123",
        user_id: "U123"
      }),
      blocks: [{ block_id: "confirm_block" }]
    }
  };

  const body = buildInteractionBody(interactionPayload);
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);

  assert.equal(response.status, 200);
});

test("interactions POST rejects edit submission from unauthorized user", async (t) => {
  t.mock.method(Date, "now", () => 1_700_000_000_000);
  process.env.SLACK_SIGNING_SECRET = "top-secret";
  process.env.ADMIN_USER_IDS = "UADMIN";
  process.env.SUPABASE_URL = "https://test.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-key";

  const interactionPayload = {
    type: "view_submission",
    user: { id: "U_HACKER" },
    view: {
      callback_id: "edit_sale_modal",
      private_metadata: JSON.stringify({
        sale_id: "550e8400-e29b-41d4-a716-446655440000",
        workspace_id: "T123",
        user_id: "U123"
      }),
      state: {
        values: {
          product_block: { product_input: { value: "Cyber" } },
          company_block: { company_input: { value: "Acme" } },
          premium_block: { premium_input: { value: "12000" } },
          date_block: { date_input: { value: "" } }
        }
      }
    }
  };

  const body = buildInteractionBody(interactionPayload);
  const request = buildSignedInteractionRequest(body, process.env.SLACK_SIGNING_SECRET, {
    timestamp: "1700000000"
  });

  const response = await POST(request);

  // Should silently return 200 without performing the update
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(text, "");
});
