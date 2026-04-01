import {
  buildMonthlySalesReportParts,
  createSupabaseAdminClient,
  ephemeralResponse,
  isAdminUser,
  postSlackMessage
} from "../commands.js";

async function postMonthlyFailure(channelId, message) {
  const { error } = await postSlackMessage(channelId, `Monthly update failed.\n${message}`);
  return error;
}

export async function runMonthlyUpdateForWorkspace(supabase, workspaceId) {
  const { data: configRow, error: configError } = await supabase
    .from("config")
    .select("updates_channel_id")
    .eq("workspace_id", workspaceId)
    .maybeSingle();

  if (configError) {
    return {
      ok: false,
      responseText: `Failed to load workspace config.\n${configError.message}`
    };
  }

  if (!configRow?.updates_channel_id) {
    return {
      ok: false,
      responseText: "Updates channel not set"
    };
  }

  const updatesChannelId = configRow.updates_channel_id;
  const report = await buildMonthlySalesReportParts(supabase, workspaceId);

  if (report.error) {
    const botPostError = await postMonthlyFailure(updatesChannelId, report.error);

    if (botPostError) {
      return {
        ok: false,
        responseText: `Failed to build monthly report.\n${report.error}\nFailed to post error notice.\n${botPostError}`
      };
    }

    return {
      ok: false,
      responseText: `Monthly update failure posted to <#${updatesChannelId}>.`
    };
  }

  for (const partText of report.parts) {
    const { error: slackPostError } = await postSlackMessage(updatesChannelId, partText);

    if (slackPostError) {
      const botPostError = await postMonthlyFailure(updatesChannelId, `Failed to post monthly update.\n${slackPostError}`);

      if (botPostError) {
        return {
          ok: false,
          responseText: `Failed to post monthly update.\n${slackPostError}\nFailed to post error notice.\n${botPostError}`
        };
      }

      return {
        ok: false,
        responseText: `Monthly update failure posted to <#${updatesChannelId}>.`
      };
    }
  }

  return {
    ok: true,
    responseText: `Monthly update sent to <#${updatesChannelId}>.`
  };
}

export async function handleMonthlyUpdateCommand(payload) {
  if (!isAdminUser(payload?.userId)) {
    return ephemeralResponse("Unauthorized slack user - see environment variables");
  }

  const supabase = createSupabaseAdminClient();

  if (!supabase) {
    return ephemeralResponse("Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel.");
  }

  if (!payload.workspaceId) {
    return ephemeralResponse("Slack request did not include workspace information.");
  }

  const result = await runMonthlyUpdateForWorkspace(supabase, payload.workspaceId);
  return ephemeralResponse(result.responseText);
}
