import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { handleClearRawDataCommand } from "./commands/clearrawdata.js";
import { handleDumpRawDataCommand } from "./commands/dumprawdata.js";
import { handleHelpCommand } from "./commands/help.js";
import { handleSaleCommand } from "./commands/sale.js";
import { handleSetLeaderboardCommand } from "./commands/setleaderboard.js";
import { handleSetSalesCommand } from "./commands/setsales.js";
import { handleSetUpdatesCommand } from "./commands/setupdates.js";

const helpText =
  "*Supported commands:*\n*/sale* product, company, annual premium\n*/setleaderboard* - Sets the leaderboard channel\n*/setsales* - Sets the sales channel\n*/setupdates* - Sets the weekly/monthly updates channel\n*/help* - Display a list of supported commands";

const commandHandlers = {
  "/help": handleHelpCommand,
  "/sale": handleSaleCommand,
  "/setleaderboard": handleSetLeaderboardCommand,
  "/setsales": handleSetSalesCommand,
  "/setupdates": handleSetUpdatesCommand,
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

export async function upsertWorkspaceChannelConfig(supabase, workspaceId, columnName, channelId) {
  const payload = {
    workspace_id: workspaceId,
    [columnName]: channelId
  };

  return supabase
    .from("config")
    .upsert(payload, {
      onConflict: "workspace_id"
    })
    .select()
    .single();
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

export async function postSlackMessage(channel, text) {
  const botToken = process.env.SLACK_BOT_TOKEN;

  if (!botToken) {
    return {
      error: "Slack bot token is not configured. Add SLACK_BOT_TOKEN in Vercel."
    };
  }

  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${botToken}`,
      "Content-Type": "application/json; charset=utf-8"
    },
    body: JSON.stringify({
      channel,
      text
    })
  });

  const result = await response.json();

  if (!response.ok || !result.ok) {
    return {
      error: result.error || `Slack API request failed with status ${response.status}`
    };
  }

  return {
    error: null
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





