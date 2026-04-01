import {
  createSupabaseAdminClient,
  formatCurrency,
  inChannelResponse,
  parseSaleCommandText,
  postSlackMessage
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
    .select("leaderboard_channel_id, sales_channel_id, updates_channel_id")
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
  const updatesChannelId = configRow?.updates_channel_id;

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
  }

  if (!updatesChannelId) {
    responseLines.push("Updates channel not set");
  }

  if (responseLines.length === 0) {
    responseLines.push(`Sale recorded with id ${saleRow.id}.`);
  }

  return inChannelResponse(responseLines.join("\n"));
}




