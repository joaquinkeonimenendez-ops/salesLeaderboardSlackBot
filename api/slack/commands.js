module.exports = (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).send("Method Not Allowed");
  }

  if (req.body?.command !== "/hello") {
    return res.status(404).send("Unknown command");
  }

  return res.status(200).json({
    response_type: "ephemeral",
    text: "Hello World!"
  });
};
