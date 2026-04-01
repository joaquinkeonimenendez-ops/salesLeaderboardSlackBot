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
  const supabase = createSupabaseAdminClient();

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
    .from("sales_data")
    .insert({
      workspace_id: payload.workspaceId,
      user_id: payload.userId,
      product: parsedSale.product,
      company: parsedSale.company,
      annual_premium: parsedSale.annualPremium
    })
    .select("id")
    .single();

  if (saleInsertError) {
    return `Failed to record sale.\n${saleInsertError.message}`;
  }

  const responseLines = [`Sale recorded with id ${saleRow.id}.`];
  const salesChannelId = configRow?.sales_channel_id;
  const leaderboardChannelId = configRow?.leaderboard_channel_id;
  const leaderboardMessageTsList = normalizeLeaderboardMessageTsList(configRow);
  const updatesChannelId = configRow?.updates_channel_id;

  const { error: leaderboardUpdateError } = await supabase.rpc("increment_leaderboard_totals", {
    input_workspace_id: payload.workspaceId,
    input_user_id: payload.userId,
    input_annual_premium: parsedSale.annualPremium
  });

  if (leaderboardUpdateError) {
    responseLines.push(`Failed to update leaderboard totals.\n${leaderboardUpdateError.message}`);
  }

  if (!salesChannelId) {
    responseLines.push("Sales channel not set");
  } else {
    const announcement = `SALE! | <@${payload.userId}> | ${parsedSale.product} | ${parsedSale.company} | ${formatCurrency(parsedSale.annualPremium)}\nID: ${saleRow.id}`;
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

