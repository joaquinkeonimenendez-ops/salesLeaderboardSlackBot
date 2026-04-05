import {
  createSupabaseAdminClient,
  ephemeralResponse,
  isAdminUser,
  rebuildLeaderboardProjection,
  normalizeLeaderboardMessageTsList,
  upsertWorkspaceConfig,
  verifySlackChannelAccess
} from "../commands.js";

export async function handleSetLeaderboardCommand(payload) {
  if (!isAdminUser(payload?.userId)) {
    return ephemeralResponse("Unauthorized slack user - see environment variables");
  }

  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.channelId) {
    return ephemeralResponse("Slack request did not include workspace or channel information.");
  }

  const channelAccessCheck = await verifySlackChannelAccess(payload.channelId, "leaderboard channel setup");

  if (channelAccessCheck.error) {
    return ephemeralResponse(channelAccessCheck.error);
  }

  const { data: existingConfigRow, error: configLoadError } = await supabase
    .from("config")
    .select("leaderboard_channel_id, leaderboard_message_ts_list")
    .eq("workspace_id", payload.workspaceId)
    .maybeSingle();

  if (configLoadError) {
    return ephemeralResponse(`Failed to load leaderboard configuration.\n${configLoadError.message}`);
  }

  const { error } = await upsertWorkspaceConfig(supabase, payload.workspaceId, {
    leaderboard_channel_id: payload.channelId,
    leaderboard_message_ts_list: []
  });

  if (error) {
    return ephemeralResponse(`Failed to save leaderboard configuration.\n${error.message}`);
  }

  const rebuildResult = await rebuildLeaderboardProjection(
    supabase,
    payload.workspaceId,
    payload.channelId,
    existingConfigRow?.leaderboard_channel_id ?? null,
    normalizeLeaderboardMessageTsList(existingConfigRow)
  );

  if (rebuildResult.error) {
    return ephemeralResponse(rebuildResult.error);
  }

  const responseLines = [`Month-to-date leaderboard channel set to <#${payload.channelId}> for workspace ${payload.workspaceId}.`];

  for (const warning of rebuildResult.warnings ?? []) {
    responseLines.push(warning);
  }

  return ephemeralResponse(responseLines.join("\n"));
}

