import {
  createSupabaseAdminClient,
  ephemeralResponse,
  isAdminUser,
  upsertWorkspaceChannelConfig,
  verifySlackChannelAccess
} from "../commands.js";

export async function handleSetUpdatesCommand(payload) {
  return handleSetUpdatesCommandWithDependencies(payload, {
    supabase: createSupabaseAdminClient()
  });
}

export async function handleSetUpdatesCommandWithDependencies(payload, dependencies) {
  if (!isAdminUser(payload?.userId)) {
    return ephemeralResponse("Unauthorized slack user - see environment variables");
  }

  const supabase = dependencies?.supabase ?? createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.channelId) {
    return ephemeralResponse("Slack request did not include workspace or channel information.");
  }

  const channelAccessCheck = await verifySlackChannelAccess(payload.channelId, "updates channel setup");

  if (channelAccessCheck.error) {
    return ephemeralResponse(channelAccessCheck.error);
  }

  const { error } = await upsertWorkspaceChannelConfig(
    supabase,
    payload.workspaceId,
    "updates_channel_id",
    payload.channelId
  );

  if (error) {
    return ephemeralResponse(`Failed to set update channel.\n${error.message}`);
  }

  return ephemeralResponse(`Update channel set to <#${payload.channelId}> for workspace ${payload.workspaceId}.`);
}

