import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { tempFolder } from "./fake-tools.js";

/** A project folder holding these files, by path from the folder. */
export async function project(files: Record<string, string | Buffer>): Promise<string> {
  const folder = await tempFolder();
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
    await writeFile(path.join(folder, name), content);
  }
  return folder;
}
