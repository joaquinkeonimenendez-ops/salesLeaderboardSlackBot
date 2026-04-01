import {
  buildWeeklySalesReportParts,
  createSupabaseAdminClient,
  ephemeralResponse,
  postSlackMessage
} from "../commands.js";

async function postWeeklyFailure(channelId, message) {
  const { error } = await postSlackMessage(channelId, `Weekly update failed.\n${message}`);
  return error;
}

export async function handleWeeklyUpdateCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId) {
    return ephemeralResponse("Slack request did not include workspace information.");
  }

  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("updates_channel_id")
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (configError) {
    return ephemeralResponse(`Failed to load workspace config.\n${configError.message}`);
  }

  if (!configRow?.updates_channel_id) {
    return ephemeralResponse("Updates channel not set");
  }

  const updatesChannelId = configRow.updates_channel_id;
  const report = await buildWeeklySalesReportParts(supabase, payload.workspaceId);

  if (report.error) {
    const botPostError = await postWeeklyFailure(updatesChannelId, report.error);

    if (botPostError) {
      return ephemeralResponse(`Failed to build weekly report.\n${report.error}\nFailed to post error notice.\n${botPostError}`);
    }

    return ephemeralResponse(`Weekly update failure posted to <#${updatesChannelId}>.`);
  }

  for (const partText of report.parts) {
    const { error: slackPostError } = await postSlackMessage(updatesChannelId, partText);

    if (slackPostError) {
      const botPostError = await postWeeklyFailure(updatesChannelId, `Failed to post weekly update.\n${slackPostError}`);

      if (botPostError) {
        return ephemeralResponse(`Failed to post weekly update.\n${slackPostError}\nFailed to post error notice.\n${botPostError}`);
      }

      return ephemeralResponse(`Weekly update failure posted to <#${updatesChannelId}>.`);
    }
  }

  return ephemeralResponse(`Weekly update sent to <#${updatesChannelId}>.`);
}
