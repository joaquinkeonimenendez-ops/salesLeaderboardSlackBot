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

  if (command !== "/hello") {
    return new Response("Unknown command", {
      status: 404
    });
  }

  return Response.json({
    response_type: "in_channel",
    text: "Hello World!"
  });
}
