import { execFile } from "node:child_process";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { hasCode } from "@codual/replay-runner";
import { languageOf } from "./languages.js";
import { MARKER_TEXT } from "./marker.js";
import { OFF_LIMITS } from "./project-file.js";
import { MAX_FILE_BYTES } from "./text-file.js";

const run = promisify(execFile);
const MAX_WALKED_FILES = 50_000;
const GIT_TIMEOUT_MS = 30_000;
const GIT_OUTPUT_BYTES = 16 * 1024 * 1024;
/** `git grep` exits 1 when nothing matches. */
const NO_MATCHES = 1;

/** The source files holding Replay's marker, by path from the project folder, and what couldn't be looked through. */
export interface MarkedFiles {
  files: string[];
  notes: string[];
}

/**
 * The project's source files holding Replay's marker, so a debug log missing from the list is still found. In a git
 * repository it asks git, which skips ignored files; elsewhere it walks the project, past the folders Replay never
 * edits, symlinks, and files too big or binary for Replay to have edited.
 */
export async function markedFiles(folder: string): Promise<MarkedFiles> {
  const root = await realpath(folder);
  const fromGit = await gitMarkedFiles(root);
  const found = fromGit ?? (await walkedMarkedFiles(root));
  return { ...found, files: found.files.filter(isDebugLogTarget) };
}

const isDebugLogTarget = (name: string) =>
  languageOf(name) !== undefined && !name.split("/").some((part) => OFF_LIMITS.has(part));

/** The tracked and untracked, not ignored, text files holding the marker; undefined outside a git repository. */
async function gitMarkedFiles(root: string): Promise<MarkedFiles | undefined> {
  try {
    const { stdout } = await run(
      "git",
      ["grep", "-l", "-z", "-I", "--untracked", "--fixed-strings", MARKER_TEXT, "--", "."],
      { cwd: root, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_OUTPUT_BYTES },
    );
    return { files: stdout.split("\0").filter((name) => name !== ""), notes: [] };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === NO_MATCHES)
      return { files: [], notes: [] };
    return undefined;
  }
}

async function walkedMarkedFiles(root: string): Promise<MarkedFiles> {
  const files: string[] = [];
  const folders = [""];
  let walked = 0;
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
      const name = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory() && !OFF_LIMITS.has(entry.name)) folders.push(name);
      else if (entry.isFile() && isDebugLogTarget(name)) {
        if (++walked > MAX_WALKED_FILES)
          return { files, notes: [`Looked through the first ${MAX_WALKED_FILES} source files only.`] };
        if (await holdsMarker(path.join(root, name))) files.push(name);
      }
    }
  }
  return { files, notes: [] };
}

/** True for a text file small enough for Replay to have edited that holds the marker. */
async function holdsMarker(file: string): Promise<boolean> {
  try {
    if ((await stat(file)).size > MAX_FILE_BYTES) return false;
    const bytes = await readFile(file);
    return !bytes.includes(0) && bytes.includes(MARKER_TEXT);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return false;
    throw error;
  }
}
