import { formatSlackCodeBlock, ephemeralResponse, createSupabaseAdminClient, isAdminUser } from "../commands.js";

export async function handleDumpRawDataCommand(payload) {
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
    { data: configData, error: configError },
    { data: salesData, error: salesError },
    { data: leaderboardData, error: leaderboardError }
  ] = await Promise.all([
    supabase.from("config").select("*").eq("workspace_id", payload.workspaceId),
    supabase.from("sales_data").select("*").eq("workspace_id", payload.workspaceId),
    supabase.from("leaderboard_all_time").select("*").eq("workspace_id", payload.workspaceId)
  ]);

  if (configError || salesError || leaderboardError) {
    const errorText = [
      configError ? `config: ${configError.message}` : null,
      salesError ? `sales_data: ${salesError.message}` : null,
      leaderboardError ? `leaderboard_all_time: ${leaderboardError.message}` : null
    ]
      .filter(Boolean)
      .join("\n");

    return ephemeralResponse(`Failed to dump raw data.\n${errorText}`);
  }

  return ephemeralResponse(
    [
      `*Raw data dump for workspace ${payload.workspaceId}:*`,
      formatSlackCodeBlock("config", configData),
      formatSlackCodeBlock("sales_data", salesData),
      formatSlackCodeBlock("leaderboard_all_time", leaderboardData)
    ].join("\n\n")
  );
}

