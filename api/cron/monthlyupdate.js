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
  console.log("[cron][monthly] request received");

  if (!verifyCronRequest(request)) {
    console.log("[cron][monthly] unauthorized request");
    return unauthorizedResponse();
  }

  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    console.log("[cron][monthly] supabase not configured");
    return Response.json({ success: false, error: "Supabase is not configured." }, { status: 500 });
  }

  const { data: configRows, error } = await supabase
    .from("config")
    .select("workspace_id")
    .order("workspace_id", { ascending: true });

  if (error) {
    console.log("[cron][monthly] failed to load config rows", error.message);
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }

  console.log(`[cron][monthly] workspaces found: ${configRows?.length ?? 0}`);

  const results = [];

  for (const row of configRows ?? []) {
    console.log(`[cron][monthly] running workspace ${row.workspace_id}`);
    const result = await runMonthlyUpdateForWorkspace(supabase, row.workspace_id);
    console.log(`[cron][monthly] workspace ${row.workspace_id} result ok=${result.ok} message=${result.responseText}`);
    results.push({ workspace_id: row.workspace_id, ok: result.ok, message: result.responseText });
  }

  console.log("[cron][monthly] finished", JSON.stringify(results));

  if (results.length === 0) {
    return Response.json(
      {
        success: false,
        error: "No workspaces configured.",
        results
      },
      { status: 500 }
    );
  }

  const hasFailures = results.some((result) => !result.ok);

  return Response.json(
    {
      success: !hasFailures,
      results
    },
    { status: hasFailures ? 500 : 200 }
  );
}
