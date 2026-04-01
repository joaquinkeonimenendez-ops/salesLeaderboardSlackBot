import { ephemeralResponse, createSupabaseAdminClient, isAdminUser } from "../commands.js";

export async function handleClearRawDataCommand(payload) {
  if (!isAdminUser(payload?.userId)) {
    return ephemeralResponse("Unauthorized slack user - see environment variables");
  }

  if (!payload?.workspaceId) {
    return ephemeralResponse("Slack request did not include workspace information.");
  }

  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  const [
    { error: salesDeleteError, count: salesDeletedCount },
    { error: leaderboardDeleteError, count: leaderboardDeletedCount },
    { error: configDeleteError, count: configDeletedCount }
  ] = await Promise.all([
    supabase.from("sales_data").delete({ count: "exact" }).eq("workspace_id", payload.workspaceId),
    supabase.from("leaderboard_all_time").delete({ count: "exact" }).eq("workspace_id", payload.workspaceId),
    supabase.from("config").delete({ count: "exact" }).eq("workspace_id", payload.workspaceId)
  ]);

  if (salesDeleteError || leaderboardDeleteError || configDeleteError) {
    const errorText = [
      salesDeleteError ? `sales_data: ${salesDeleteError.message}` : null,
      leaderboardDeleteError ? `leaderboard_all_time: ${leaderboardDeleteError.message}` : null,
      configDeleteError ? `config: ${configDeleteError.message}` : null
    ]
      .filter(Boolean)
      .join("\n");

    return ephemeralResponse(`Failed to clear raw data.\n${errorText}`);
  }

  return ephemeralResponse(
    `Raw data cleared for workspace ${payload.workspaceId}.\nconfig rows deleted: ${configDeletedCount ?? 0}\nsales_data rows deleted: ${salesDeletedCount ?? 0}\nleaderboard_all_time rows deleted: ${leaderboardDeletedCount ?? 0}`
  );
}

