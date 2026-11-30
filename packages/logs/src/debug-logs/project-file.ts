import { mkdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { hasCode } from "../has-code.js";

/** Folders Replay never edits: version control, dependencies, build output and its own. */
export const OFF_LIMITS: ReadonlySet<string> = new Set([
  ".git",
  ".replay",
  "node_modules",
  "Pods",
  "build",
  ".build",
  "DerivedData",
  "dist",
  ".gradle",
]);

/** A source file in the project: its real path, and its path from the project folder with `/` between parts. */
export interface ProjectFile {
  path: string;
  name: string;
}

/**
 * The project file `file` names, checked where it really is after symlinks: inside `folder`, outside the folders
 * Replay never edits, and a regular file. Undefined when there is no such file.
 */
export async function projectFile(folder: string, file: string): Promise<ProjectFile | undefined> {
  const root = await realpath(folder);
  const target = await realpath(path.resolve(root, file)).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  if (target === undefined) return undefined;
  const relative = path.relative(root, target);
  const parts = relative.split(path.sep);
  if (relative === "" || parts[0] === ".." || path.isAbsolute(relative))
    throw new Error(`${file} is outside the project.`);
  const offLimits = parts.find((part) => OFF_LIMITS.has(part));
  if (offLimits !== undefined) throw new Error(`${file} is in ${offLimits}, which Replay doesn't edit.`);
  if (!(await stat(target)).isFile()) throw new Error(`${file} isn't a file.`);
  return { path: target, name: parts.join("/") };
}

/** The project's own `.replay` folder, made if missing; fails when it is a link out of the project. */
export async function replayFolderInside(folder: string): Promise<string> {
  const replayFolder = path.join(folder, ".replay");
  await mkdir(replayFolder, { recursive: true });
  const expected = path.join(await realpath(folder), ".replay");
  if ((await realpath(replayFolder)) !== expected) throw new Error(".replay is a link out of the project.");
  return expected;
}

/** A folder of the project's own `.replay`, made if missing; fails when it, or `.replay`, is a link out of it. */
export async function replaySubfolderInside(folder: string, name: string): Promise<string> {
  const subfolder = path.join(await replayFolderInside(folder), name);
  await mkdir(subfolder, { recursive: true });
  if ((await realpath(subfolder)) !== subfolder)
    throw new Error(`.replay/${name} is a link out of the project.`);
  return subfolder;
}
