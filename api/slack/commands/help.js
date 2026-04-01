import { getHelpText, inChannelResponse } from "../commands.js";

export async function handleHelpCommand() {
  return inChannelResponse(getHelpText());
}
