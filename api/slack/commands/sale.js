import {
  buildAllTimeLeaderboardText,
  createSupabaseAdminClient,
  formatCurrency,
  inChannelResponse,
  parseSaleCommandText,
  postSlackMessage,
  updateSlackMessage
} from "../commands.js";

export async function handleSaleCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return inChannelResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.userId) {
    return inChannelResponse("Slack request did not include workspace or user information.");
  }

  const parsedSale = parseSaleCommandText(payload.text);

  if (parsedSale.error) {
    return inChannelResponse(parsedSale.error);
  }

  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("leaderboard_channel_id, leaderboard_message_ts, sales_channel_id, updates_channel_id")
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (configError) {
    return inChannelResponse(`Failed to load workspace config.\n${configError.message}`);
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
    return inChannelResponse(`Failed to record sale.\n${saleInsertError.message}`);
  }

  const responseLines = [`Sale recorded with id ${saleRow.id}.`];
  const salesChannelId = configRow?.sales_channel_id;
  const leaderboardChannelId = configRow?.leaderboard_channel_id;
  const leaderboardMessageTs = configRow?.leaderboard_message_ts;
  const updatesChannelId = configRow?.updates_channel_id;

  const { data: existingLeaderboardRow, error: leaderboardFetchError } = await supabase
    .from("leaderboard_all_time")
    .select("total_annual_premium, sale_count")
    .eq("workspace_id", payload.workspaceId)
    .eq("user_id", payload.userId)
    .maybeSingle();

  if (leaderboardFetchError) {
    responseLines.push(`Failed to update leaderboard totals.\n${leaderboardFetchError.message}`);
  } else {
    const nextTotalAnnualPremium =
      Number(existingLeaderboardRow?.total_annual_premium ?? 0) + parsedSale.annualPremium;
    const nextSaleCount = Number(existingLeaderboardRow?.sale_count ?? 0) + 1;

    const { error: leaderboardUpsertError } = await supabase
      .from("leaderboard_all_time")
      .upsert(
        {
          workspace_id: payload.workspaceId,
          user_id: payload.userId,
          total_annual_premium: nextTotalAnnualPremium,
          sale_count: nextSaleCount,
          updated_at: new Date().toISOString()
        },
        {
          onConflict: "workspace_id,user_id"
        }
      );

    if (leaderboardUpsertError) {
      responseLines.push(`Failed to update leaderboard totals.\n${leaderboardUpsertError.message}`);
    }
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
  } else if (!leaderboardMessageTs) {
    responseLines.push("Leaderboard message not set");
  } else {
    const leaderboard = await buildAllTimeLeaderboardText(supabase, payload.workspaceId);

    if (leaderboard.error) {
      responseLines.push(`Failed to build leaderboard message.\n${leaderboard.error}`);
    } else {
      const { error: leaderboardUpdateError } = await updateSlackMessage(
        leaderboardChannelId,
        leaderboardMessageTs,
        leaderboard.text
      );

      if (leaderboardUpdateError) {
        responseLines.push(`Failed to refresh leaderboard message.\n${leaderboardUpdateError}`);
      }
    }
  }

  if (!updatesChannelId) {
    responseLines.push("Updates channel not set");
  }

  return inChannelResponse(responseLines.join("\n"));
}
