export function GET() {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "POST"
    }
  });
}

export async function POST(request) {
  const formData = await request.formData();
  const command = formData.get("command");

  if (command === "/hello") {
    return Response.json({
      response_type: "in_channel",
      text: "Hello World!"
    });
  }

  if (command === "/help") {
    return Response.json({
      response_type: "in_channel",
      text: "*Supported commands:*\n*/sale* product, company, annual premium\n*/setLeaderboardChannel* - Sets the leaderboard channel\n*/setSalesChannel* - Sets the sales channel"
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
