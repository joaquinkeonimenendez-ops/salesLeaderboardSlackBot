import {
  buildWeeklySalesReportParts,
  createSupabaseAdminClient,
  inChannelResponse,
  postSlackMessage
} from "../commands.js";

export async function handleWeeklyUpdateCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return inChannelResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId) {
    return inChannelResponse("Slack request did not include workspace information.");
  }

  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("updates_channel_id")
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (configError) {
    return inChannelResponse(`Failed to load workspace config.\n${configError.message}`);
  }

  if (!configRow?.updates_channel_id) {
    return inChannelResponse("Updates channel not set");
  }

  const report = await buildWeeklySalesReportParts(supabase, payload.workspaceId);

  if (report.error) {
    return inChannelResponse(`Failed to build weekly report.\n${report.error}`);
  }

  for (const partText of report.parts) {
    const { error: slackPostError } = await postSlackMessage(configRow.updates_channel_id, partText);

    if (slackPostError) {
      return inChannelResponse(`Failed to post weekly update.\n${slackPostError}`);
    }
  }

  return inChannelResponse(`Weekly update sent to <#${configRow.updates_channel_id}>.`);
}
