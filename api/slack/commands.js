import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const helpText =
  "*Supported commands:*\n*/sale* product, company, annual premium\n*/setleaderboard* - Sets the leaderboard channel\n*/setsales* - Sets the sales channel\n*/help* - Display a list of supported commands";

export function GET() {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "POST"
    }
  });
}

function createSupabaseAdminClient() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseSecretKey) {
    return null;
  }

  return createClient(supabaseUrl, supabaseSecretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
}

function formatSlackCodeBlock(label, data) {
  const json = JSON.stringify(data, null, 2);
  return `*${label}*\n\`\`\`${json}\`\`\``;
}

async function upsertWorkspaceChannelConfig(supabase, workspaceId, columnName, channelId) {
  const payload = {
    workspace_id: workspaceId,
    [columnName]: channelId
  };

  return supabase
    .from("config")
    .upsert(payload, {
      onConflict: "workspace_id"
    })
    .select()
    .single();
}

export async function POST(request) {
  const signingSecret = process.env.SLACK_SIGNING_SECRET;
  const timestamp = request.headers.get("x-slack-request-timestamp");
  const slackSignature = request.headers.get("x-slack-signature");
  const rawBody = await request.text();

  if (!signingSecret) {
    return new Response("Server misconfiguration", {
      status: 500
    });
  }

  if (!timestamp || !slackSignature) {
    return new Response("Unauthorized", {
      status: 401
    });
  }

  const ageInSeconds = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (!Number.isFinite(ageInSeconds) || Math.abs(ageInSeconds) > 60 * 5) {
    return new Response("Unauthorized", {
      status: 401
    });
  }

  const baseString = `v0:${timestamp}:${rawBody}`;
  const expectedSignature = `v0=${crypto
    .createHmac("sha256", signingSecret)
    .update(baseString, "utf8")
    .digest("hex")}`;

  const providedSignature = Buffer.from(slackSignature, "utf8");
  const computedSignature = Buffer.from(expectedSignature, "utf8");
  const signaturesMatch =
    providedSignature.length === computedSignature.length &&
    crypto.timingSafeEqual(providedSignature, computedSignature);

  if (!signaturesMatch) {
    return new Response("Unauthorized", {
      status: 401
    });
  }

  const formData = new URLSearchParams(rawBody);
  const command = formData.get("command");
  const workspaceId = formData.get("team_id");
  const channelId = formData.get("channel_id");

  if (command === "/help") {
    return Response.json({
      response_type: "in_channel",
      text: helpText
    });
  }

  if (command === "/sale") {
    return Response.json({
      response_type: "in_channel",
      text: "/sale recieved. Functionality for this command will be added soon."
    });
  }

  if (command === "/setleaderboard") {
    const supabase = createSupabaseAdminClient();

    if (!supabase) {
      return Response.json({
        response_type: "in_channel",
        text: "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel."
      });
    }

    if (!workspaceId || !channelId) {
      return Response.json({
        response_type: "in_channel",
        text: "Slack request did not include workspace or channel information."
      });
    }

    const { error } = await upsertWorkspaceChannelConfig(
      supabase,
      workspaceId,
      "leaderboard_channel_id",
      channelId
    );

    if (error) {
      return Response.json({
        response_type: "in_channel",
        text: `Failed to set leaderboard channel.\n${error.message}`
      });
    }

    return Response.json({
      response_type: "in_channel",
      text: `Leaderboard channel set to <#${channelId}> for workspace ${workspaceId}.`
    });
  }

  if (command === "/setsales") {
    const supabase = createSupabaseAdminClient();

    if (!supabase) {
      return Response.json({
        response_type: "in_channel",
        text: "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel."
      });
    }

    if (!workspaceId || !channelId) {
      return Response.json({
        response_type: "in_channel",
        text: "Slack request did not include workspace or channel information."
      });
    }

    const { error } = await upsertWorkspaceChannelConfig(
      supabase,
      workspaceId,
      "sales_channel_id",
      channelId
    );

    if (error) {
      return Response.json({
        response_type: "in_channel",
        text: `Failed to set sales channel.\n${error.message}`
      });
    }

    return Response.json({
      response_type: "in_channel",
      text: `Sales channel set to <#${channelId}> for workspace ${workspaceId}.`
    });
  }

  if (command === "/dumprawdata") {
    const supabase = createSupabaseAdminClient();

    if (!supabase) {
      return Response.json({
        response_type: "in_channel",
        text: "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel."
      });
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

      return Response.json({
        response_type: "in_channel",
        text: `Failed to dump raw data.\n${errorText}`
      });
    }

    return Response.json({
      response_type: "in_channel",
      text: [
        "*Raw data dump:*",
        formatSlackCodeBlock("config", configData),
        formatSlackCodeBlock("sales_data", salesData)
      ].join("\n\n")
    });
  }

  if (command === "/clearrawdata") {
    const supabase = createSupabaseAdminClient();

    if (!supabase) {
      return Response.json({
        response_type: "in_channel",
        text: "Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY in Vercel."
      });
    }

    const [
      { error: salesDeleteError, count: salesDeletedCount },
      { error: configDeleteError, count: configDeletedCount }
    ] = await Promise.all([
      supabase.from("sales_data").delete({ count: "exact" }).not("id", "is", null),
      supabase.from("config").delete({ count: "exact" }).not("workspace_id", "is", null)
    ]);

    if (salesDeleteError || configDeleteError) {
      const errorText = [
        salesDeleteError ? `sales_data: ${salesDeleteError.message}` : null,
        configDeleteError ? `config: ${configDeleteError.message}` : null
      ]
        .filter(Boolean)
        .join("\n");

      return Response.json({
        response_type: "in_channel",
        text: `Failed to clear raw data.\n${errorText}`
      });
    }

    return Response.json({
      response_type: "in_channel",
      text: `Raw data cleared.\nconfig rows deleted: ${configDeletedCount ?? 0}\nsales_data rows deleted: ${salesDeletedCount ?? 0}`
    });
  }

  if (!command) {
    return new Response("Unknown command", {
      status: 404
    });
  }

  return new Response("Unknown command", {
    status: 404
  });
}
