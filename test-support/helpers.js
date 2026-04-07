import crypto from "node:crypto";

export function buildSlackBody(overrides = {}) {
  const params = new URLSearchParams({
    team_id: "T123",
    channel_id: "C123",
    user_id: "U123",
    command: "/help",
    text: "",
    response_url: "https://hooks.slack.test/response",
    ...overrides
  });

  return params.toString();
}

export function buildSignedSlackRequest(body, signingSecret, init = {}) {
  const timestamp = init.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac("sha256", signingSecret)
    .update(`v0:${timestamp}:${body}`, "utf8")
    .digest("hex")}`;

  return new Request("https://example.test/api/slack/commands", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
      ...(init.headers ?? {})
    },
    body
  });
}

export function createSalesQueryRecorder(result = { data: [], error: null }) {
  const state = {
    workspaceId: null,
    gteValue: null,
    ltValue: null,
    selectedColumns: null
  };

  const builder = {
    select(columns) {
      state.selectedColumns = columns;
      return builder;
    },
    eq(column, value) {
      if (column === "workspace_id") {
        state.workspaceId = value;
      }

      return builder;
    },
    gte(_column, value) {
      state.gteValue = value;
      return builder;
    },
    lt(_column, value) {
      state.ltValue = value;
      return Promise.resolve(result);
    }
  };

  return {
    state,
    supabase: {
      from(tableName) {
        if (tableName !== "sales_data") {
          throw new Error(`Unexpected table: ${tableName}`);
        }

        return builder;
      }
    }
  };
}

export function buildInteractionBody(interactionPayload) {
  const payload = JSON.stringify(interactionPayload);
  return `payload=${encodeURIComponent(payload)}`;
}

export function buildSignedInteractionRequest(body, signingSecret, init = {}) {
  const timestamp = init.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = `v0=${crypto
    .createHmac("sha256", signingSecret)
    .update(`v0:${timestamp}:${body}`, "utf8")
    .digest("hex")}`;

  return new Request("https://example.test/api/slack/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
      ...(init.headers ?? {})
    },
    body
  });
}
