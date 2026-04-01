import { createSupabaseAdminClient, ephemeralResponse, isAdminUser } from "../commands.js";

export async function handleClearSalesDataCommand(payload) {
  return handleClearSalesDataCommandWithDependencies(payload, {
    supabase: createSupabaseAdminClient()
  });
}

export async function handleClearSalesDataCommandWithDependencies(payload, dependencies) {
  if (!isAdminUser(payload?.userId)) {
    return ephemeralResponse("Unauthorized slack user - see environment variables");
  }

  if (!payload?.workspaceId) {
    return ephemeralResponse("Slack request did not include workspace information.");
  }

  const supabase = dependencies?.supabase ?? createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  const [
    { error: salesDeleteError, count: salesDeletedCount },
    { error: leaderboardDeleteError, count: leaderboardDeletedCount }
  ] = await Promise.all([
    supabase.from("sales_data").delete({ count: "exact" }).eq("workspace_id", payload.workspaceId),
    supabase.from("leaderboard_all_time").delete({ count: "exact" }).eq("workspace_id", payload.workspaceId)
  ]);

  if (salesDeleteError || leaderboardDeleteError) {
    const errorText = [
      salesDeleteError ? `sales_data: ${salesDeleteError.message}` : null,
      leaderboardDeleteError ? `leaderboard_all_time: ${leaderboardDeleteError.message}` : null
    ]
      .filter(Boolean)
      .join("\n");

    return ephemeralResponse(`Failed to clear sales data.\n${errorText}`);
  }

  return ephemeralResponse(
    `Sales data cleared for workspace ${payload.workspaceId}.\nsales_data rows deleted: ${salesDeletedCount ?? 0}\nleaderboard_all_time rows deleted: ${leaderboardDeletedCount ?? 0}`
  );
}
