import crypto from "node:crypto";

const helpText =
  "*Supported commands:*\n*/sale* product, company, annual premium\n*/setLeaderboardChannel* - Sets the leaderboard channel\n*/setSalesChannel* - Sets the sales channel\n*/dumpRawData* - Prints all raw data for debugging purposes\n*/clearRawData* - Clears all raw data used for debugging purposes\n*/help* - Display a list of supported commands";

export function GET() {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "POST"
    }
  });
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

  if (command === "/setLeaderboardChannel") {
    return Response.json({
      response_type: "in_channel",
      text: "/setLeaderboardChannel recieved. Functionality for this command will be added soon."
    });
  }

  if (command === "/setSalesChannel") {
    return Response.json({
      response_type: "in_channel",
      text: "/setSalesChannel recieved. Functionality for this command will be added soon."
    });
  }

  if (command === "/dumpRawData") {
    return Response.json({
      response_type: "in_channel",
      text: "/dumpRawData recieved. Functionality for this command will be added soon."
    });
  }

  if (command === "/clearRawData") {
    return Response.json({
      response_type: "in_channel",
      text: "/clearRawData recieved. Functionality for this command will be added soon."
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
