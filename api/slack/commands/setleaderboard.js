import {
  buildAllTimeLeaderboardParts,
  createSupabaseAdminClient,
  ephemeralResponse,
  postSlackMessage,
  upsertWorkspaceConfig
} from "../commands.js";

export async function handleSetLeaderboardCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.channelId) {
    return ephemeralResponse("Slack request did not include workspace or channel information.");
  }

  const leaderboard = await buildAllTimeLeaderboardParts(supabase, payload.workspaceId);

  if (leaderboard.error) {
    return ephemeralResponse(`Failed to build leaderboard message.\n${leaderboard.error}`);
  }

  const messageTsList = [];

  for (const partText of leaderboard.parts) {
    const postResult = await postSlackMessage(payload.channelId, partText);

    if (postResult.error) {
      return ephemeralResponse(`Failed to create leaderboard message.\n${postResult.error}`);
    }

    messageTsList.push(postResult.ts);
  }

  const { error } = await upsertWorkspaceConfig(supabase, payload.workspaceId, {
    leaderboard_channel_id: payload.channelId,
    leaderboard_message_ts_list: messageTsList
  });

  if (error) {
    return ephemeralResponse(`Failed to save leaderboard configuration.\n${error.message}`);
  }

  return ephemeralResponse(
    `Leaderboard channel set to <#${payload.channelId}> for workspace ${payload.workspaceId}.`
  );
}

