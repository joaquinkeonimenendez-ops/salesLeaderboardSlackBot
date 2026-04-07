import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { waitUntil } from "@vercel/functions";
import { handleClearSalesDataCommand } from "./commands/clearsalesdata.js";
import { handleHelpCommand } from "./commands/help.js";
import { handleMonthlyUpdateCommand } from "./commands/monthlyupdate.js";
import { handleSaleCommand, processSaleCommand } from "./commands/sale.js";
import { handleSetLeaderboardCommand } from "./commands/setleaderboard.js";
import { handleSetSalesCommand } from "./commands/setsales.js";
import { handleSetUpdatesCommand } from "./commands/setupdates.js";
import { handleEditCommand } from "./commands/edit.js";
import { handleWeeklyUpdateCommand } from "./commands/weeklyupdate.js";

const helpText = [
  "*Supported Commands:*",
  "*/sale* product, company, annual premium, effective start date (MM/DD/YYYY, optional)",
  "*/edit* <sale_id> - Edit or delete a past sale (Can only edit your own, admin can edit anyones)",
  "*/help* - Display a list of supported commands",
  "",
  "*Admin Commands:* (Admin user ids are stored in env)",
  "*/setleaderboard* - Sets the month-to-date leaderboard channel",
  "*/setsales* - Sets the sales channel",
  "*/setupdates* - Sets the weekly/monthly updates channel",
  "*/clearsalesdata* - Clears sales data for this workspace"
].join("\n");

const commandHandlers = {
  "/help": handleHelpCommand,
  "/sale": handleSaleCommand,
  "/setleaderboard": handleSetLeaderboardCommand,
  "/setsales": handleSetSalesCommand,
  "/setupdates": handleSetUpdatesCommand,
  "/weeklyupdate": handleWeeklyUpdateCommand,
  "/monthlyupdate": handleMonthlyUpdateCommand,
  "/clearsalesdata": handleClearSalesDataCommand,
  "/edit": handleEditCommand
};

const businessTimeZone = "America/Los_Angeles";
const weekdayIndexByName = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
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

export function ephemeralResponse(text) {
  return Response.json({
    response_type: "ephemeral",
    text
  });
}

export function ephemeralBlocksResponse(text, blocks) {
  return Response.json({
    response_type: "ephemeral",
    text,
    blocks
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

export function getAdminUserIds() {
  return new Set(
    (process.env.ADMIN_USER_IDS ?? "")
      .split(",")
      .map((userId) => userId.trim())
      .filter(Boolean)
  );
}

export function isAdminUser(userId) {
  return Boolean(userId) && getAdminUserIds().has(userId);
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

  if (parts.length < 3 || parts.length > 4) {
    return {
      error: "Usage: /sale product, company, annual premium, effective start date (optional, MM/DD/YYYY)"
    };
  }

  const [product, company, annualPremiumRaw, effectiveStartDateRaw] = parts;
  const normalizedAmount = annualPremiumRaw.replace(/[$,\s]/g, "");
  const annualPremium = Number(normalizedAmount);

  if (!Number.isFinite(annualPremium)) {
    return {
      error: "Annual premium must be a number. Example: /sale Cyber, Acme, 12000"
    };
  }

  if (annualPremium <= 0) {
    return {
      error: "Annual premium must be greater than zero. Example: /sale Cyber, Acme, 12000"
    };
  }

  let effectiveStartDate = null;

  if (effectiveStartDateRaw) {
    const datePattern = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
    const match = effectiveStartDateRaw.match(datePattern);

    if (!match) {
      return {
        error: "Effective start date must be in MM/DD/YYYY format. Example: /sale Cyber, Acme, 12000, 04/01/2026"
      };
    }

    const [, month, day, year] = match.map(Number);
    const date = new Date(year, month - 1, day);

    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return {
        error: "Effective start date is not a valid date. Example: /sale Cyber, Acme, 12000, 04/01/2026"
      };
    }

    effectiveStartDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return {
    product,
    company,
    annualPremium,
    effectiveStartDate
  };
}

export async function callSlackApi(method, body) {
  const botToken = process.env.SLACK_BOT_TOKEN;

  if (!botToken) {
    return {
      error: "Slack bot token is not configured. Add SLACK_BOT_TOKEN in Vercel."
    };
  }

  let response;

  try {
    response = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${botToken}`,
        "Content-Type": "application/json; charset=utf-8"
      },
      body: JSON.stringify(body)
    });
  } catch (error) {
    return {
      error: `Slack API request failed before a response was received: ${error.message}`
    };
  }

  let result;

  try {
    result = await response.json();
  } catch (error) {
    return {
      error: `Slack API returned a non-JSON response with status ${response.status}: ${error.message}`
    };
  }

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

export async function verifySlackChannelAccess(channel, purpose) {
  const probeText = `Slack bot channel access check for ${purpose}. This message will be removed immediately.`;
  const { error: postError, ts } = await postSlackMessage(channel, probeText);

  if (postError) {
    return {
      error: `Failed to verify bot access to <#${channel}>.\n${postError}\nMake sure the bot has been invited to the channel first by running /invite @<botname> in <#${channel}>.`
    };
  }

  const { error: deleteError } = await deleteSlackMessage(channel, ts);

  if (deleteError) {
    return {
      error: `Bot can post to <#${channel}>, but failed to remove the temporary verification message.\n${deleteError}`
    };
  }

  return {
    error: null
  };
}

export async function postSlackDelayedResponse(responseUrl, text, responseType = "ephemeral") {
  if (!responseUrl) {
    return {
      error: "Slack response URL is missing."
    };
  }

  try {
    const response = await fetch(responseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8"
      },
      body: JSON.stringify({
        response_type: responseType,
        text
      })
    });

    if (!response.ok) {
      return {
        error: `Slack delayed response failed with status ${response.status}`
      };
    }
  } catch (error) {
    return {
      error: `Slack delayed response failed before a response was received: ${error.message}`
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

function getBusinessDateParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short"
  }).formatToParts(date);

  const lookup = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));

  return {
    year: Number(lookup.year),
    month: Number(lookup.month),
    day: Number(lookup.day),
    weekday: lookup.weekday
  };
}

function getBusinessDateTimeParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23"
  }).formatToParts(date);

  const lookup = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  const normalizedHour = lookup.hour === "24" ? 0 : Number(lookup.hour);

  return {
    year: Number(lookup.year),
    month: Number(lookup.month),
    day: Number(lookup.day),
    hour: normalizedHour,
    minute: Number(lookup.minute),
    second: Number(lookup.second)
  };
}

function shiftDays(parts, days) {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  utcDate.setUTCDate(utcDate.getUTCDate() + days);
  return {
    year: utcDate.getUTCFullYear(),
    month: utcDate.getUTCMonth() + 1,
    day: utcDate.getUTCDate()
  };
}

function dateKey(parts) {
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function getUtcDateForBusinessMidnight(parts) {
  let utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0));
  const desiredValue = Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actualParts = getBusinessDateTimeParts(utcDate);
    const actualValue = Date.UTC(
      actualParts.year,
      actualParts.month - 1,
      actualParts.day,
      actualParts.hour,
      actualParts.minute,
      actualParts.second
    );
    const diff = desiredValue - actualValue;

    if (diff === 0) {
      return utcDate;
    }

    utcDate = new Date(utcDate.getTime() + diff);
  }

  return utcDate;
}

function formatReportDate(parts) {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(utcDate);
}

function buildReportParts(titlePrefix, rows, startParts, endParts) {
  const title = `:calendar: ${titlePrefix}\n${formatReportDate(startParts)} - ${formatReportDate(endParts)}`;

  if (rows.length === 0) {
    return [`${title}\nPart 1 of 1\nNo sales recorded yet.`];
  }

  const aggregates = new Map();

  for (const row of rows) {
    const existing = aggregates.get(row.user_id) ?? {
      user_id: row.user_id,
      sale_count: 0,
      total_annual_premium: 0
    };

    existing.sale_count += 1;
    existing.total_annual_premium += Number(row.annual_premium ?? 0);
    aggregates.set(row.user_id, existing);
  }

  const rankedRows = [...aggregates.values()].sort((left, right) => {
    if (right.total_annual_premium !== left.total_annual_premium) {
      return right.total_annual_premium - left.total_annual_premium;
    }

    return right.sale_count - left.sale_count;
  });

  const partSize = 20;
  const rowGroups = [];

  for (let index = 0; index < rankedRows.length; index += partSize) {
    rowGroups.push(rankedRows.slice(index, index + partSize));
  }

  return rowGroups.map((part, partIndex) => {
    const lines = partIndex === 0
      ? [title, `Part ${partIndex + 1} of ${rowGroups.length}`]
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
}

export async function buildMonthToDateLeaderboardParts(supabase, workspaceId) {
  const currentParts = getBusinessDateParts(new Date());
  const startParts = {
    year: currentParts.year,
    month: currentParts.month,
    day: 1
  };
  const nextMonthParts = currentParts.month === 12
    ? { year: currentParts.year + 1, month: 1, day: 1 }
    : { year: currentParts.year, month: currentParts.month + 1, day: 1 };
  const startUtc = getUtcDateForBusinessMidnight(startParts);
  const endExclusiveUtc = getUtcDateForBusinessMidnight(nextMonthParts);
  const { data, error } = await supabase
    .from("sales_data")
    .select("user_id, annual_premium, timestamp")
    .eq("workspace_id", workspaceId)
    .gte("timestamp", startUtc.toISOString())
    .lt("timestamp", endExclusiveUtc.toISOString());

  if (error) {
    return {
      error: error.message
    };
  }

  if (!data || data.length === 0) {
    return {
      error: null,
      parts: [`*Month-to-date leaderboard*\n${formatReportDate(startParts)} - ${formatReportDate(currentParts)}\nPart 1 of 1\nNo sales recorded yet.`]
    };
  }

  return {
    error: null,
    parts: buildReportParts("MONTH-TO-DATE LEADERBOARD", data, startParts, currentParts).map((partText, index) =>
      index === 0 ? partText.replace(":calendar: MONTH-TO-DATE LEADERBOARD", "*Month-to-date leaderboard*") : partText
    )
  };
}

/*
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
      parts: ["*All time leaderboard*\n\nPart 1 of 1\nNo sales recorded yet."]
    };
  }

  const partSize = 20;
  const rowGroups = [];

  for (let index = 0; index < data.length; index += partSize) {
    rowGroups.push(data.slice(index, index + partSize));
  }

  const parts = rowGroups.map((part, partIndex) => {
    const lines = partIndex === 0
      ? ["*All time leaderboard*", "", `Part ${partIndex + 1} of ${rowGroups.length}`]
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
*/

async function postLeaderboardParts(channelId, parts) {
  const messageTsList = [];

  for (const partText of parts) {
    const { error, ts } = await postSlackMessage(channelId, partText);

    if (error) {
      return {
        error,
        messageTsList
      };
    }

    messageTsList.push(ts);
  }

  return {
    error: null,
    messageTsList
  };
}

async function deleteSlackMessages(channelId, messageTsList) {
  const errors = [];

  for (const ts of messageTsList) {
    const { error } = await deleteSlackMessage(channelId, ts);

    if (error) {
      errors.push(error);
    }
  }

  return errors;
}

function formatSlackCleanupErrors(prefix, errors) {
  if (errors.length === 0) {
    return null;
  }

  return `${prefix}\n${errors.join("\n")}`;
}

export async function rebuildLeaderboardProjection(
  supabase,
  workspaceId,
  leaderboardChannelId,
  previousChannelId = null,
  previousMessageTsList = []
) {
  const leaderboard = await buildMonthToDateLeaderboardParts(supabase, workspaceId);

  if (leaderboard.error) {
    return {
      error: `Failed to build leaderboard message.\n${leaderboard.error}`,
      warnings: []
    };
  }

  const postResult = await postLeaderboardParts(leaderboardChannelId, leaderboard.parts);

  if (postResult.error) {
    const cleanupErrors = await deleteSlackMessages(leaderboardChannelId, postResult.messageTsList);
    const cleanupText = formatSlackCleanupErrors(
      "Failed to clean up newly created leaderboard message(s).",
      cleanupErrors
    );

    return {
      error: [
        `Failed to create leaderboard message.\n${postResult.error}`,
        cleanupText
      ]
        .filter(Boolean)
        .join("\n"),
      warnings: []
    };
  }

  const { error: configUpdateError } = await upsertWorkspaceConfig(supabase, workspaceId, {
    leaderboard_channel_id: leaderboardChannelId,
    leaderboard_message_ts_list: postResult.messageTsList
  });

  if (configUpdateError) {
    const cleanupErrors = await deleteSlackMessages(leaderboardChannelId, postResult.messageTsList);
    const cleanupText = formatSlackCleanupErrors(
      "Failed to clean up newly created leaderboard message(s).",
      cleanupErrors
    );

    return {
      error: [
        `Failed to save leaderboard message list.\n${configUpdateError.message}`,
        cleanupText
      ]
        .filter(Boolean)
        .join("\n"),
      warnings: []
    };
  }

  const cleanupWarnings = [];

  if (previousChannelId && previousMessageTsList.length > 0) {
    const cleanupErrors = await deleteSlackMessages(previousChannelId, previousMessageTsList);
    const cleanupText = formatSlackCleanupErrors(
      "Failed to remove old leaderboard message(s).",
      cleanupErrors
    );

    if (cleanupText) {
      cleanupWarnings.push(cleanupText);
    }
  }

  return {
    error: null,
    warnings: cleanupWarnings,
    messageTsList: postResult.messageTsList
  };
}

export async function syncLeaderboardProjection(supabase, workspaceId, leaderboardChannelId, existingMessageTsList) {
  if (existingMessageTsList.length === 0) {
    return rebuildLeaderboardProjection(supabase, workspaceId, leaderboardChannelId);
  }

  const leaderboard = await buildMonthToDateLeaderboardParts(supabase, workspaceId);

  if (leaderboard.error) {
    return {
      error: `Failed to build leaderboard message.\n${leaderboard.error}`,
      warnings: []
    };
  }

  const nextMessageTsList = [...existingMessageTsList];
  const sharedCount = Math.min(nextMessageTsList.length, leaderboard.parts.length);

  for (let index = 0; index < sharedCount; index += 1) {
    const { error: leaderboardUpdateError } = await updateSlackMessage(
      leaderboardChannelId,
      nextMessageTsList[index],
      leaderboard.parts[index]
    );

    if (leaderboardUpdateError) {
      return rebuildLeaderboardProjection(
        supabase,
        workspaceId,
        leaderboardChannelId,
        leaderboardChannelId,
        existingMessageTsList
      );
    }
  }

  if (leaderboard.parts.length > nextMessageTsList.length) {
    const additionalPostResult = await postLeaderboardParts(
      leaderboardChannelId,
      leaderboard.parts.slice(nextMessageTsList.length)
    );

    if (additionalPostResult.error) {
      const cleanupErrors = await deleteSlackMessages(leaderboardChannelId, additionalPostResult.messageTsList);
      const cleanupText = formatSlackCleanupErrors(
        "Failed to clean up newly created leaderboard message(s).",
        cleanupErrors
      );

      return {
        error: [
          `Failed to create additional leaderboard message.\n${additionalPostResult.error}`,
          cleanupText
        ]
          .filter(Boolean)
          .join("\n"),
        warnings: []
      };
    }

    nextMessageTsList.push(...additionalPostResult.messageTsList);

    const { error: configUpdateError } = await upsertWorkspaceConfig(supabase, workspaceId, {
      leaderboard_channel_id: leaderboardChannelId,
      leaderboard_message_ts_list: nextMessageTsList
    });

    if (configUpdateError) {
      const cleanupErrors = await deleteSlackMessages(leaderboardChannelId, additionalPostResult.messageTsList);
      const cleanupText = formatSlackCleanupErrors(
        "Failed to clean up newly created leaderboard message(s).",
        cleanupErrors
      );

      return {
        error: [
          `Failed to save leaderboard message list.\n${configUpdateError.message}`,
          cleanupText
        ]
          .filter(Boolean)
          .join("\n"),
        warnings: []
      };
    }

    return {
      error: null,
      warnings: [],
      messageTsList: nextMessageTsList
    };
  }

  if (leaderboard.parts.length < nextMessageTsList.length) {
    const deletedMessageTsList = nextMessageTsList.slice(leaderboard.parts.length);
    nextMessageTsList.length = leaderboard.parts.length;

    const { error: configUpdateError } = await upsertWorkspaceConfig(supabase, workspaceId, {
      leaderboard_channel_id: leaderboardChannelId,
      leaderboard_message_ts_list: nextMessageTsList
    });

    if (configUpdateError) {
      return {
        error: `Failed to save leaderboard message list.\n${configUpdateError.message}`,
        warnings: []
      };
    }

    const cleanupErrors = await deleteSlackMessages(leaderboardChannelId, deletedMessageTsList);
    const cleanupText = formatSlackCleanupErrors(
      "Failed to remove extra leaderboard message(s).",
      cleanupErrors
    );

    return {
      error: null,
      warnings: cleanupText ? [cleanupText] : [],
      messageTsList: nextMessageTsList
    };
  }

  return {
    error: null,
    warnings: [],
    messageTsList: nextMessageTsList
  };
}

export async function syncLeaderboardAfterSaleChange(supabase, workspaceId) {
  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("leaderboard_channel_id, leaderboard_message_ts_list")
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  if (configError) {
    return { error: `Failed to load workspace config.\n${configError.message}` };
  }

  if (!configRow?.leaderboard_channel_id) {
    return { error: null, warnings: [] };
  }

  return syncLeaderboardProjection(
    supabase,
    workspaceId,
    configRow.leaderboard_channel_id,
    normalizeLeaderboardMessageTsList(configRow)
  );
}

export async function buildWeeklySalesReportParts(supabase, workspaceId) {
  const currentParts = getBusinessDateParts(new Date());
  const weekdayIndex = weekdayIndexByName[currentParts.weekday] ?? 0;
  const endParts = shiftDays(currentParts, -weekdayIndex - 1);
  const startParts = shiftDays(endParts, -6);
  const endExclusiveParts = shiftDays(endParts, 1);
  const startUtc = getUtcDateForBusinessMidnight(startParts);
  const endExclusiveUtc = getUtcDateForBusinessMidnight(endExclusiveParts);
  const { data, error } = await supabase
    .from("sales_data")
    .select("user_id, annual_premium, timestamp")
    .eq("workspace_id", workspaceId)
    .gte("timestamp", startUtc.toISOString())
    .lt("timestamp", endExclusiveUtc.toISOString());

  if (error) {
    return {
      error: error.message
    };
  }

  return {
    error: null,
    parts: buildReportParts("WEEKLY RESULTS", data ?? [], startParts, endParts)
  };
}

export async function buildMonthlySalesReportParts(supabase, workspaceId) {
  const currentParts = getBusinessDateParts(new Date());
  const endExclusiveParts = {
    year: currentParts.year,
    month: currentParts.month,
    day: 1
  };
  const endParts = shiftDays(
    endExclusiveParts,
    -1
  );
  const startParts = {
    year: endParts.year,
    month: endParts.month,
    day: 1
  };
  const startUtc = getUtcDateForBusinessMidnight(startParts);
  const endExclusiveUtc = getUtcDateForBusinessMidnight(endExclusiveParts);
  const { data, error } = await supabase
    .from("sales_data")
    .select("user_id, annual_premium, timestamp")
    .eq("workspace_id", workspaceId)
    .gte("timestamp", startUtc.toISOString())
    .lt("timestamp", endExclusiveUtc.toISOString());

  if (error) {
    return {
      error: error.message
    };
  }

  return {
    error: null,
    parts: buildReportParts("MONTHLY RESULTS", data ?? [], startParts, endParts)
  };
}

export async function verifySlackRequest(request) {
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
    text: formData.get("text"),
    responseUrl: formData.get("response_url"),
    triggerId: formData.get("trigger_id")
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

  if (payload.command === "/sale" && payload.responseUrl) {
    waitUntil(
      (async () => {
        try {
          const resultText = await processSaleCommand(payload);
          await postSlackDelayedResponse(payload.responseUrl, resultText);
        } catch (error) {
          await postSlackDelayedResponse(
            payload.responseUrl,
            `Failed to process sale.\n${error instanceof Error ? error.message : "Unknown error"}`
          );
        }
      })()
    );

    return ephemeralResponse("Processing sale...");
  }

  return handler(payload);
}

