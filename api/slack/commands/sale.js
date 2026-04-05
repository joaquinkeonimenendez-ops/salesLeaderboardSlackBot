import {
  createSupabaseAdminClient,
  formatCurrency,
  ephemeralResponse,
  normalizeLeaderboardMessageTsList,
  parseSaleCommandText,
  postSlackMessage,
  syncLeaderboardProjection
} from "../commands.js";

export async function processSaleCommand(payload) {
  return processSaleCommandWithDependencies(payload, {
    supabase: createSupabaseAdminClient()
  });
}

export async function processSaleCommandWithDependencies(payload, dependencies) {
  const supabase = dependencies?.supabase ?? createSupabaseAdminClient();

  if (!supabase) {
    return "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.";
  }

  if (!payload.workspaceId || !payload.userId) {
    return "Slack request did not include workspace or user information.";
  }

  const parsedSale = parseSaleCommandText(payload.text);

  if (parsedSale.error) {
    return parsedSale.error;
  }

  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("leaderboard_channel_id, leaderboard_message_ts_list, sales_channel_id, updates_channel_id")
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (configError) {
    return `Failed to load workspace config.\n${configError.message}`;
  }

  const { data: saleRow, error: saleInsertError } = await supabase
    .rpc("record_sale", {
      input_workspace_id: payload.workspaceId,
      input_user_id: payload.userId,
      input_product: parsedSale.product,
      input_company: parsedSale.company,
      input_annual_premium: parsedSale.annualPremium,
      input_effective_start_date: parsedSale.effectiveStartDate
    })
    .single();

  if (saleInsertError) {
    return `Failed to record sale.\n${saleInsertError.message}`;
  }

  const saleId = saleRow?.sale_id;

  if (!saleId) {
    return "Failed to record sale.\nDatabase function did not return a sale id.";
  }

  const responseLines = [`Sale recorded with id ${saleId}.`];
  const salesChannelId = configRow?.sales_channel_id;
  const leaderboardChannelId = configRow?.leaderboard_channel_id;
  const leaderboardMessageTsList = normalizeLeaderboardMessageTsList(configRow);
  const updatesChannelId = configRow?.updates_channel_id;

  if (!salesChannelId) {
    responseLines.push("Sales channel not set");
  } else {
    const effectiveDateLine = parsedSale.effectiveStartDate
      ? `ID: ${saleId} | Effective: ${parsedSale.effectiveStartDate}`
      : `ID: ${saleId}`;
    const announcement = `🚀 SALE! | <@${payload.userId}> | ${parsedSale.product} | ${parsedSale.company} | ${formatCurrency(parsedSale.annualPremium)}\n${effectiveDateLine}`;
    const { error: slackPostError } = await postSlackMessage(salesChannelId, announcement);

    if (slackPostError) {
      responseLines.push(`Failed to post sale announcement.\n${slackPostError}`);
    }
  }

  if (!leaderboardChannelId) {
    responseLines.push("Leaderboard channel not set");
  } else {
    const leaderboardSyncResult = await syncLeaderboardProjection(
      supabase,
      payload.workspaceId,
      leaderboardChannelId,
      leaderboardMessageTsList
    );

    if (leaderboardSyncResult.error) {
      responseLines.push(leaderboardSyncResult.error);
    }

    for (const warning of leaderboardSyncResult.warnings ?? []) {
      responseLines.push(warning);
    }
  }

  if (!updatesChannelId) {
    responseLines.push("Updates channel not set");
  }

  return responseLines.join("\n");
}

export async function handleSaleCommand(payload) {
  const responseText = await processSaleCommand(payload);
  return ephemeralResponse(responseText);
}

