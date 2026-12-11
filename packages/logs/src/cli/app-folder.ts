import { stat } from "node:fs/promises";
import path from "node:path";

/** The folder as a full path, or the current one when none was typed; fails when there's no folder there. */
export async function resolveAppFolder(typed = "."): Promise<string> {
  const folder = path.resolve(typed);
  const found = await stat(folder).catch(() => undefined);
  if (found?.isDirectory() !== true) throw new Error(`There's no folder at ${typed}.`);
  return folder;
}
