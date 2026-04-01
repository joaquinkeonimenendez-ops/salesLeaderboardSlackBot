import { createSupabaseAdminClient } from "../slack/commands.js";
import { runMonthlyUpdateForWorkspace } from "../slack/commands/monthlyupdate.js";

function unauthorizedResponse() {
  return new Response("Unauthorized", { status: 401 });
}

function verifyCronRequest(request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");

  return Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`;
}

export async function GET(request) {
  if (!verifyCronRequest(request)) {
    return unauthorizedResponse();
  }

  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return Response.json({ success: false, error: "Supabase is not configured." }, { status: 500 });
  }

  const { data: configRows, error } = await supabase
    .from("config")
    .select("workspace_id")
    .not("updates_channel_id", "is", null);

  if (error) {
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }

  const results = [];

  for (const row of configRows ?? []) {
    const result = await runMonthlyUpdateForWorkspace(supabase, row.workspace_id);
    results.push({ workspace_id: row.workspace_id, ok: result.ok, message: result.responseText });
  }

  return Response.json({ success: true, results });
}
