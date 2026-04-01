import {
  createSupabaseAdminClient,
  inChannelResponse,
  upsertWorkspaceChannelConfig
} from "../commands.js";

export async function handleSetUpdatesCommand(payload) {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return inChannelResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId || !payload.channelId) {
    return inChannelResponse("Slack request did not include workspace or channel information.");
  }

  const { error } = await upsertWorkspaceChannelConfig(
    supabase,
    payload.workspaceId,
    "updates_channel_id",
    payload.channelId
  );

  if (error) {
    return inChannelResponse(`Failed to set update channel.\n${error.message}`);
  }

  return inChannelResponse(`Update channel set to <#${payload.channelId}> for workspace ${payload.workspaceId}.`);
}
