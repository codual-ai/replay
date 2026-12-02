import { parseArgs } from "node:util";
import {
  addDebugLog,
  addedReport,
  debugLogList,
  debugLogRequestSchema,
  listDebugLogs,
  listReport,
  parseTag,
  removalReport,
  removeDebugLogs,
} from "@codual/replay";
import { readPositionals } from "./positionals.js";

const PLACE = /^(.+):(\d+)$/;

const SUBCOMMANDS: ReadonlyMap<string, (args: readonly string[], folder: string) => Promise<void>> = new Map([
  ["add", add],
  ["list", list],
  ["remove", remove],
  ["check", check],
]);

/** True when `replay logs` was given one of the debug log commands rather than a tag to capture. */
export const isDebugLogCommand = (name: string | undefined) => name !== undefined && SUBCOMMANDS.has(name);

/** `replay logs <add|list|remove|check> …`: Replay's debug logs in the project in `folder`, the current one by default. */
export async function debugLogs(args: readonly string[], folder = process.cwd()): Promise<void> {
  const [name = "", ...rest] = args;
  const run = SUBCOMMANDS.get(name);
  if (run === undefined) throw new Error("Use replay logs add, list, remove or check.");
  await run(rest, folder);
}

async function add(args: readonly string[], folder: string): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { expression: { type: "string" } },
  });
  const [tagText, placeText, message, ...extra] = positionals;
  const place = PLACE.exec(placeText ?? "");
  if (tagText === undefined || place?.[1] === undefined)
    throw new Error("Use replay logs add <tag> <file>:<line> [message] [--expression <code>].");
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const request = debugLogRequestSchema.safeParse({
    tag: tagText,
    file: place[1],
    line: Number(place[2]),
    message,
    expression: values.expression,
  });
  if (!request.success) {
    const [issue] = request.error.issues;
    throw new Error(`The ${issue?.path.join(".") ?? "debug log"}: ${issue?.message ?? "invalid."}`);
  }
  const added = await addDebugLog(folder, request.data);
  process.stdout.write(`${addedReport(added)}\n`);
}

async function list(args: readonly string[], folder: string): Promise<void> {
  process.stdout.write(`${listReport(await listDebugLogs(folder, optionalTag(args)))}\n`);
}

async function remove(args: readonly string[], folder: string): Promise<void> {
  const removal = await removeDebugLogs(folder, optionalTag(args));
  const isAnyLeft = removal.statuses.some(({ state }) => state.kind === "edited");
  if (isAnyLeft || removal.unchecked.length > 0) throw new Error(removalReport(removal));
  process.stdout.write(`${removalReport(removal)}\n`);
}

/** Fails while any debug log is still in the code, for a pre-commit hook. */
async function check(args: readonly string[], folder: string): Promise<void> {
  const extra = readPositionals(args);
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const { statuses, unchecked, notes } = await listDebugLogs(folder);
  for (const note of notes) process.stderr.write(`${note}\n`);
  const left = statuses.filter(({ state }) => state.kind !== "gone");
  const stillInCode =
    left.length === 0 ? [] : ["Replay's debug logs are still in the code:", debugLogList(left)];
  const problems = [...stillInCode, ...unchecked];
  if (problems.length > 0) throw new Error([...problems, "Run replay logs remove."].join("\n"));
  process.stdout.write("No debug logs in the code.\n");
}

function optionalTag(args: readonly string[]) {
  const [tagText, ...extra] = readPositionals(args);
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  return tagText === undefined ? undefined : parseTag(tagText);
}
