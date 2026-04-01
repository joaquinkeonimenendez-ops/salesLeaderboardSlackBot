import { formatSlackCodeBlock, ephemeralResponse, createSupabaseAdminClient, isAdminUser } from "../commands.js";

export async function handleDumpRawDataCommand(payload) {
  if (!isAdminUser(payload?.userId)) {
    return ephemeralResponse("Unauthorized slack user - see environment variables");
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
    supabase.from("config").select("*"),
    supabase.from("sales_data").select("*"),
    supabase.from("leaderboard_all_time").select("*")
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
      "*Raw data dump:*",
      formatSlackCodeBlock("config", configData),
      formatSlackCodeBlock("sales_data", salesData),
      formatSlackCodeBlock("leaderboard_all_time", leaderboardData)
    ].join("\n\n")
  );
}

