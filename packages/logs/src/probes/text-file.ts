import { randomUUID } from "node:crypto";
import { chmod, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const MAX_FILE_BYTES = 4 * 1024 * 1024;
const BYTE_ORDER_MARK = "﻿";
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A file's text without its byte order mark, and the mark, so it is written back where it was. */
interface Decoded {
  mark: string;
  text: string;
}

/** The file's text; fails for a file too big to be source, or one that isn't UTF-8 text. `name` is shown in errors. */
export async function readText(file: string, name: string): Promise<string> {
  return decode(await readFile(file), name).text;
}

/**
 * Writes `change(text)` over the file's text, drafting it in `drafts` (Replay's own folder, so no draft is ever left
 * beside the app's source) and moving it in whole. Fails if the file changed meanwhile. Returns false when the change
 * left the text as it was.
 */
export async function editText(
  file: string,
  name: string,
  drafts: string,
  change: (text: string) => string,
): Promise<boolean> {
  const [{ mode, dev }, draftsFolder] = await Promise.all([stat(file), stat(drafts)]);
  if (dev !== draftsFolder.dev)
    throw new Error(`.replay is on another disk from ${name}, so Replay can't edit it.`);
  const before = await readFile(file);
  const { mark, text } = decode(before, name);
  const changed = change(text);
  if (changed === text) return false;
  const draft = path.join(drafts, `${randomUUID()}.draft`);
  try {
    await writeFile(draft, `${mark}${changed}`, { flag: "wx", mode });
    await chmod(draft, mode);
    if (!before.equals(await readFile(file)))
      throw new Error(`${name} changed while Replay edited it. Try again.`);
    await rename(draft, file);
    return true;
  } finally {
    await rm(draft, { force: true });
  }
}

function decode(bytes: Buffer, name: string): Decoded {
  if (bytes.length > MAX_FILE_BYTES)
    throw new Error(`${name} is over ${MAX_FILE_BYTES / 1024 / 1024} MB; Replay only edits source files.`);
  const notText = new Error(`${name} isn't a text file.`);
  if (bytes.includes(0)) throw notText;
  try {
    const decoded = UTF8.decode(bytes);
    const mark = decoded.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : "";
    return { mark, text: decoded.slice(mark.length) };
  } catch {
    throw notText;
  }
}
