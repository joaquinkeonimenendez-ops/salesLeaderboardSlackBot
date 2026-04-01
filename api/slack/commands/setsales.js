import {
  createSupabaseAdminClient,
  ephemeralResponse,
  isAdminUser,
  upsertWorkspaceChannelConfig
} from "../commands.js";

export async function handleSetSalesCommand(payload) {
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

  const { error } = await upsertWorkspaceChannelConfig(
    supabase,
    payload.workspaceId,
    "sales_channel_id",
    payload.channelId
  );

  if (error) {
    return ephemeralResponse(`Failed to set sales channel.\n${error.message}`);
  }

  return ephemeralResponse(`Sales channel set to <#${payload.channelId}> for workspace ${payload.workspaceId}.`);
}

