import { lstat, writeFile } from "node:fs/promises";
import path from "node:path";
import { hasCode } from "./has-code.js";

/**
 * Keeps the project's runs and screenshots out of git: they show the app's screens, and a crash report names the
 * Mac's user in its paths. Each folder of them that is there gets a `.gitignore`; one already there is left as it is.
 */
export async function keepOutOfGit(folder: string): Promise<void> {
  for (const name of ["runs", "screenshots", "compare"]) {
    const privateFolder = path.join(folder, ".replay", name);
    const found = await lstat(privateFolder).catch(() => undefined);
    if (found?.isDirectory()) await ignoreEverythingIn(privateFolder);
  }
}

async function ignoreEverythingIn(privateFolder: string): Promise<void> {
  await writeFile(path.join(privateFolder, ".gitignore"), "*\n", { flag: "wx" }).catch((error: unknown) => {
    if (!hasCode(error, "EEXIST")) throw error;
  });
}
