import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { hasCode } from "../has-code.js";
import { parseJson } from "../json.js";
import { tagSchema } from "../tag.js";
import { DEBUG_LOG_ID } from "./marker.js";
import { replayFolderInside } from "./project-file.js";
import { editText } from "./text-file.js";

const LEDGER_NAME = ".replay/debug-logs.json";
const EMPTY_LEDGER = `${JSON.stringify({ debugLogs: [] })}\n`;

const debugLogSchema = z.object({
  id: z.string().regex(DEBUG_LOG_ID),
  tag: tagSchema,
  /** The file's path from the project folder, with `/` between parts. */
  file: z.string().min(1),
  /** The hash of the debug log's line as added, without its indentation, so a changed line is told apart. */
  hash: z.string(),
});
const ledgerSchema = z.object({ debugLogs: z.array(debugLogSchema) });

/** A debug log Replay added: a tagged log line in a project file, marked with its id. */
export type DebugLog = z.infer<typeof debugLogSchema>;

/** A debug log's key in a project: its file and id, so a copy in another file is a debug log of its own. */
export const debugLogKey = ({ file, id }: { file: string; id: string }) => `${file}\0${id}`;

const ledgerPath = (folder: string) => path.join(folder, ...LEDGER_NAME.split("/"));

/** The project's debug logs; none when the list doesn't exist yet. Fails when it can't be read, so no debug log is forgotten. */
export async function readLedger(folder: string): Promise<DebugLog[]> {
  const text = await readFile(ledgerPath(folder), "utf8").catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  return text === undefined ? [] : parseLedger(text);
}

/** Changes the list of debug logs as it is on disk when written, so a change made meanwhile by another run is kept. */
export async function updateLedger(
  folder: string,
  change: (debugLogs: DebugLog[]) => DebugLog[],
): Promise<void> {
  const file = await ledgerInside(folder);
  await writeFile(file, EMPTY_LEDGER, { flag: "wx" }).catch((error: unknown) => {
    if (!hasCode(error, "EEXIST")) throw error;
  });
  await editText(
    file,
    LEDGER_NAME,
    path.dirname(file),
    (text) => `${JSON.stringify({ debugLogs: change(parseLedger(text)) }, null, 2)}\n`,
  );
}

function parseLedger(text: string): DebugLog[] {
  const parsed = ledgerSchema.safeParse(parseJson(text));
  if (!parsed.success)
    throw new Error(`${LEDGER_NAME} can't be read; remove the debug logs' marked lines by hand.`);
  return parsed.data.debugLogs;
}

/** The ledger's path, once `.replay` is known to be the project's own and the ledger, if any, a plain file. */
async function ledgerInside(folder: string): Promise<string> {
  const file = path.join(await replayFolderInside(folder), path.basename(LEDGER_NAME));
  const found = await lstat(file).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  if (found !== undefined && !found.isFile()) throw new Error(`${LEDGER_NAME} isn't a plain file.`);
  return file;
}
