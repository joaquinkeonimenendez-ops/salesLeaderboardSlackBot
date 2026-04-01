import { getHelpText, ephemeralResponse } from "../commands.js";

export async function handleHelpCommand() {
  return ephemeralResponse(getHelpText());
}

