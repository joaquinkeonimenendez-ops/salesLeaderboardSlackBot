import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { handleClearRawDataCommand } from "./commands/clearrawdata.js";
import { handleDumpRawDataCommand } from "./commands/dumprawdata.js";
import { handleHelpCommand } from "./commands/help.js";
import { handleSaleCommand } from "./commands/sale.js";
import { handleSetLeaderboardCommand } from "./commands/setleaderboard.js";
import { handleSetSalesCommand } from "./commands/setsales.js";
import { handleSetUpdatesCommand } from "./commands/setupdates.js";
import { handleWeeklyUpdateCommand } from "./commands/weeklyupdate.js";
import { handleMonthlyUpdateCommand } from "./commands/monthlyupdate.js";

const helpText =
  "*Supported commands:*\n*/sale* product, company, annual premium\n*/setleaderboard* - Sets the leaderboard channel\n*/setsales* - Sets the sales channel\n*/setupdates* - Sets the weekly/monthly updates channel\n*/help* - Display a list of supported commands";

const commandHandlers = {
  "/help": handleHelpCommand,
  "/sale": handleSaleCommand,
  "/setleaderboard": handleSetLeaderboardCommand,
  "/setsales": handleSetSalesCommand,
  "/setupdates": handleSetUpdatesCommand,
  "/weeklyupdate": handleWeeklyUpdateCommand,
  "/monthlyupdate": handleMonthlyUpdateCommand,
  "/dumprawdata": handleDumpRawDataCommand,
  "/clearrawdata": handleClearRawDataCommand
};

export function GET() {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "POST"
    }
  });
}

export function inChannelResponse(text) {
  return Response.json({
    response_type: "in_channel",
    text
  });
}

function errorResponse(status, text) {
  return new Response(text, {
    status
  });
}

export function getHelpText() {
  return helpText;
}

export function createSupabaseAdminClient() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseSecretKey) {
    return null;
  }

  return createClient(supabaseUrl, supabaseSecretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

export async function upsertWorkspaceConfig(supabase, workspaceId, values) {
  return supabase
    .from("config")
    .upsert(
      {
        workspace_id: workspaceId,
        ...values
      },
      {
        onConflict: "workspace_id"
      }
    )
    .select()
    .single();
}

export async function upsertWorkspaceChannelConfig(supabase, workspaceId, columnName, channelId) {
  return upsertWorkspaceConfig(supabase, workspaceId, {
    [columnName]: channelId
  });
}

export function formatSlackCodeBlock(label, data) {
  const json = JSON.stringify(data, null, 2);
  return `*${label}*\n\`\`\`${json}\`\`\``;
}

export function formatCurrency(amount) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(amount);
}

function formatLeaderboardCurrency(amount) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(amount);
}

export function parseSaleCommandText(text) {
  const parts = (text ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length !== 3) {
    return {
      error: "Usage: /sale product, company, annual premium"
    };
  }

  const [product, company, annualPremiumRaw] = parts;
  const normalizedAmount = annualPremiumRaw.replace(/[$,\s]/g, "");
  const annualPremium = Number(normalizedAmount);

  if (!Number.isFinite(annualPremium)) {
    return {
      error: "Annual premium must be a number. Example: /sale Cyber, Acme, 12000"
    };
  }

  return {
    product,
    company,
    annualPremium
  };
}

async function callSlackApi(method, body) {
  const botToken = process.env.SLACK_BOT_TOKEN;

  if (!botToken) {
    return {
      error: "Slack bot token is not configured. Add SLACK_BOT_TOKEN in Vercel."
    };
  }

  const response = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${botToken}`,
      "Content-Type": "application/json; charset=utf-8"
    },
    body: JSON.stringify(body)
  });

  const result = await response.json();

  if (!response.ok || !result.ok) {
    return {
      error: result.error || `Slack API request failed with status ${response.status}`
    };
  }

  return {
    error: null,
    data: result
  };
}

export async function postSlackMessage(channel, text) {
  const result = await callSlackApi("chat.postMessage", {
    channel,
    text
  });

  if (result.error) {
    return {
      error: result.error
    };
  }

  return {
    error: null,
    ts: result.data.ts
  };
}

export async function updateSlackMessage(channel, ts, text) {
  const result = await callSlackApi("chat.update", {
    channel,
    ts,
    text
  });

  if (result.error) {
    return {
      error: result.error
    };
  }

  return {
    error: null
  };
}

export async function deleteSlackMessage(channel, ts) {
  const result = await callSlackApi("chat.delete", {
    channel,
    ts
  });

  if (result.error) {
    return {
      error: result.error
    };
  }

  return {
    error: null
  };
}

export function normalizeLeaderboardMessageTsList(configRow) {
  if (Array.isArray(configRow?.leaderboard_message_ts_list)) {
    return configRow.leaderboard_message_ts_list.filter(Boolean);
  }

  if (typeof configRow?.leaderboard_message_ts_list === "string") {
    try {
      const parsed = JSON.parse(configRow.leaderboard_message_ts_list);
      if (Array.isArray(parsed)) {
        return parsed.filter(Boolean);
      }
    } catch {
      return configRow.leaderboard_message_ts_list ? [configRow.leaderboard_message_ts_list] : [];
    }
  }

  return [];
}

export async function buildAllTimeLeaderboardParts(supabase, workspaceId) {
  const { data, error } = await supabase
    .from("leaderboard_all_time")
    .select("user_id, sale_count, total_annual_premium")
    .eq("workspace_id", workspaceId)
    .order("total_annual_premium", { ascending: false })
    .order("sale_count", { ascending: false });

  if (error) {
    return {
      error: error.message
    };
  }

  if (!data || data.length === 0) {
    return {
      error: null,
      parts: ["Part 1 of 1\nNo sales recorded yet."]
    };
  }

  const partSize = 20;
  const rowGroups = [];

  for (let index = 0; index < data.length; index += partSize) {
    rowGroups.push(data.slice(index, index + partSize));
  }

  const parts = rowGroups.map((part, partIndex) => {
    const lines = partIndex === 0
      ? ["*All time leaderboard*", `Part ${partIndex + 1} of ${rowGroups.length}`]
      : [`Part ${partIndex + 1} of ${rowGroups.length}`];

    for (const [rowIndex, row] of part.entries()) {
      const rank = partIndex * partSize + rowIndex + 1;
      const rankLabel =
        rank === 1 ? "\u{1F947}" : rank === 2 ? "\u{1F948}" : rank === 3 ? "\u{1F949}" : `${rank}.`;
      lines.push(
        `${rankLabel} <@${row.user_id}> - ${row.sale_count} sales - ${formatLeaderboardCurrency(row.total_annual_premium)}`
      );
    }

    return lines.join("\n");
  });

  return {
    error: null,
    parts
  };
}

async function verifySlackRequest(request) {
  const signingSecret = process.env.SLACK_SIGNING_SECRET;
  const timestamp = request.headers.get("x-slack-request-timestamp");
  const slackSignature = request.headers.get("x-slack-signature");
  const rawBody = await request.text();

  if (!signingSecret) {
    return {
      errorResponse: errorResponse(500, "Server misconfiguration")
    };
  }

  if (!timestamp || !slackSignature) {
    return {
      errorResponse: errorResponse(401, "Unauthorized")
    };
  }

  const ageInSeconds = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (!Number.isFinite(ageInSeconds) || Math.abs(ageInSeconds) > 60 * 5) {
    return {
      errorResponse: errorResponse(401, "Unauthorized")
    };
  }

  const baseString = `v0:${timestamp}:${rawBody}`;
  const expectedSignature = `v0=${crypto
    .createHmac("sha256", signingSecret)
    .update(baseString, "utf8")
    .digest("hex")}`;

  const providedSignature = Buffer.from(slackSignature, "utf8");
  const computedSignature = Buffer.from(expectedSignature, "utf8");
  const signaturesMatch =
    providedSignature.length === computedSignature.length &&
    crypto.timingSafeEqual(providedSignature, computedSignature);

  if (!signaturesMatch) {
    return {
      errorResponse: errorResponse(401, "Unauthorized")
    };
  }

  return {
    errorResponse: null,
    rawBody
  };
}

function parseSlashCommandPayload(rawBody) {
  const formData = new URLSearchParams(rawBody);

  return {
    command: formData.get("command"),
    workspaceId: formData.get("team_id"),
    channelId: formData.get("channel_id"),
    userId: formData.get("user_id"),
    text: formData.get("text")
  };
}

export async function POST(request) {
  const verification = await verifySlackRequest(request);

  if (verification.errorResponse) {
    return verification.errorResponse;
  }

  const payload = parseSlashCommandPayload(verification.rawBody);

  if (!payload.command) {
    return errorResponse(404, "Unknown command");
  }

  const handler = commandHandlers[payload.command];

  if (!handler) {
    return errorResponse(404, "Unknown command");
  }

  return handler(payload);
}



