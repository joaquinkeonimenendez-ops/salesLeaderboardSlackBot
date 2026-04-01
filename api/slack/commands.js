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
import { handleWeeklyUpdateCommand } from "./commands/weeklyupdate.js";

const helpText =
  "*Supported commands:*\n*/sale* product, company, annual premium\n*/setleaderboard* - Sets the leaderboard channel\n*/setsales* - Sets the sales channel\n*/setupdates* - Sets the weekly/monthly updates channel\n*/clearsalesdata* - Clears sales and leaderboard data for this workspace (admin only)\n*/help* - Display a list of supported commands";

const commandHandlers = {
  "/help": handleHelpCommand,
  "/sale": handleSaleCommand,
  "/setleaderboard": handleSetLeaderboardCommand,
  "/setsales": handleSetSalesCommand,
  "/setupdates": handleSetUpdatesCommand,
  "/weeklyupdate": handleWeeklyUpdateCommand,
  "/monthlyupdate": handleMonthlyUpdateCommand,
  "/clearsalesdata": handleClearSalesDataCommand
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

  if (annualPremium <= 0) {
    return {
      error: "Annual premium must be greater than zero. Example: /sale Cyber, Acme, 12000"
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

function normalizeSlackMessagePayload(message) {
  if (typeof message === "string") {
    return { text: message };
  }

  return message ?? { text: "" };
}

export async function postSlackMessage(channel, message) {
  const payload = normalizeSlackMessagePayload(message);
  const result = await callSlackApi("chat.postMessage", {
    channel,
    ...payload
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

export async function updateSlackMessage(channel, ts, message) {
  const payload = normalizeSlackMessagePayload(message);
  const result = await callSlackApi("chat.update", {
    channel,
    ts,
    ...payload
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
      error: `Failed to verify bot access to <#${channel}>.\n${postError}`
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

function formatCompactReportDate(parts) {
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric"
  }).format(utcDate);
}

function buildPodiumLabel(rank) {
  if (rank === 1) {
    return ":first_place_medal:";
  }

  if (rank === 2) {
    return ":second_place_medal:";
  }

  if (rank === 3) {
    return ":third_place_medal:";
  }

  return `${rank}.`;
}

function formatSaleCount(count) {
  return `${count} ${count === 1 ? "sale" : "sales"}`;
}

function buildLeaderboardRowsText(rows, getSummary) {
  return rows
    .map((row, index) => `${buildPodiumLabel(row.rank ?? index + 1)} <@${row.user_id}> - ${getSummary(row)}`)
    .join("\n");
}

function buildSlackLeaderboardMessage({
  title,
  eyebrow,
  partIndex,
  partCount,
  rowsText,
  color,
  emptyText
}) {
  const bodyText = rowsText || emptyText;
  const fallbackText = `${title}\n${eyebrow}\nPart ${partIndex + 1} of ${partCount}\n${bodyText}`;

  return {
    text: fallbackText,
    attachments: [
      {
        color,
        blocks: [
          {
            type: "header",
            text: {
              type: "plain_text",
              text: title
            }
          },
          {
            type: "context",
            elements: [
              {
                type: "mrkdwn",
                text: eyebrow
              },
              {
                type: "mrkdwn",
                text: `Part ${partIndex + 1} of ${partCount}`
              }
            ]
          },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: bodyText
            }
          }
        ]
      }
    ]
  };
}

function buildReportParts(reportType, eyebrow, rows, startParts, endParts) {
  const title = `${reportType} Sales Report - ${formatCompactReportDate(startParts)} - ${formatReportDate(endParts)}`;

  if (rows.length === 0) {
    return [
      buildSlackLeaderboardMessage({
        title,
        eyebrow,
        partIndex: 0,
        partCount: 1,
        rowsText: "",
        color: "#E8C15A",
        emptyText: "_No sales recorded yet._"
      })
    ];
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

  return rowGroups.map((part, partIndex) => buildSlackLeaderboardMessage({
    title,
    eyebrow,
    partIndex,
    partCount: rowGroups.length,
    rowsText: buildLeaderboardRowsText(
      part.map((row, rowIndex) => ({
        ...row,
        rank: partIndex * partSize + rowIndex + 1
      })),
      (row) => `${formatSaleCount(row.sale_count)} - *${formatLeaderboardCurrency(row.total_annual_premium)}*`
    ),
    color: "#E8C15A",
    emptyText: "_No sales recorded yet._"
  }));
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
      parts: [
        buildSlackLeaderboardMessage({
          title: "All-Time Sales Leaderboard",
          eyebrow: ":trophy: *ALL-TIME LEADERBOARD*",
          partIndex: 0,
          partCount: 1,
          rowsText: "",
          color: "#3B82F6",
          emptyText: "_No sales recorded yet._"
        })
      ]
    };
  }

  const partSize = 20;
  const rowGroups = [];

  for (let index = 0; index < data.length; index += partSize) {
    rowGroups.push(data.slice(index, index + partSize));
  }

  const parts = rowGroups.map((part, partIndex) => buildSlackLeaderboardMessage({
    title: "All-Time Sales Leaderboard",
    eyebrow: ":trophy: *ALL-TIME LEADERBOARD*",
    partIndex,
    partCount: rowGroups.length,
    rowsText: buildLeaderboardRowsText(
      part.map((row, rowIndex) => ({
        ...row,
        rank: partIndex * partSize + rowIndex + 1
      })),
      (row) => `${formatSaleCount(row.sale_count)} - *${formatLeaderboardCurrency(row.total_annual_premium)}*`
    ),
    color: "#3B82F6",
    emptyText: "_No sales recorded yet._"
  }));

  return {
    error: null,
    parts
  };
}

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
  const leaderboard = await buildAllTimeLeaderboardParts(supabase, workspaceId);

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

  const leaderboard = await buildAllTimeLeaderboardParts(supabase, workspaceId);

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
    parts: buildReportParts("Weekly", ":bar_chart: *WEEKLY RESULTS*", data ?? [], startParts, endParts)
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
    parts: buildReportParts("Monthly", ":bar_chart: *MONTHLY RESULTS*", data ?? [], startParts, endParts)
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
    text: formData.get("text"),
    responseUrl: formData.get("response_url")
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

