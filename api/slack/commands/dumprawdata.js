import { formatSlackCodeBlock, inChannelResponse, createSupabaseAdminClient } from "../commands.js";

export async function handleDumpRawDataCommand() {
  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return inChannelResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  const [{ data: configData, error: configError }, { data: salesData, error: salesError }] =
    await Promise.all([
      supabase.from("config").select("*"),
      supabase.from("sales_data").select("*")
    ]);

  if (configError || salesError) {
    const errorText = [
      configError ? `config: ${configError.message}` : null,
      salesError ? `sales_data: ${salesError.message}` : null
    ]
      .filter(Boolean)
      .join("\n");

    return inChannelResponse(`Failed to dump raw data.\n${errorText}`);
  }

  return inChannelResponse(
    [
      "*Raw data dump:*",
      formatSlackCodeBlock("config", configData),
      formatSlackCodeBlock("sales_data", salesData)
    ].join("\n\n")
  );
}
