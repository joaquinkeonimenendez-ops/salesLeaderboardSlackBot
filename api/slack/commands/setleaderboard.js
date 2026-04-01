import {
  buildAllTimeLeaderboardText,
  createSupabaseAdminClient,
  inChannelResponse,
  postSlackMessage,
  upsertWorkspaceConfig
} from "../commands.js";

export async function handleSetLeaderboardCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return inChannelResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.channelId) {
    return inChannelResponse("Slack request did not include workspace or channel information.");
  }

  const leaderboard = await buildAllTimeLeaderboardText(supabase, payload.workspaceId);

  if (leaderboard.error) {
    return inChannelResponse(`Failed to build leaderboard message.\n${leaderboard.error}`);
  }

  const postResult = await postSlackMessage(payload.channelId, leaderboard.text);

  if (postResult.error) {
    return inChannelResponse(`Failed to create leaderboard message.\n${postResult.error}`);
  }

  const { error } = await upsertWorkspaceConfig(supabase, payload.workspaceId, {
    leaderboard_channel_id: payload.channelId,
    leaderboard_message_ts: postResult.ts
  });

  if (error) {
    return inChannelResponse(`Failed to save leaderboard configuration.\n${error.message}`);
  }

  return inChannelResponse(
    `Leaderboard channel set to <#${payload.channelId}> for workspace ${payload.workspaceId}.`
  );
}
