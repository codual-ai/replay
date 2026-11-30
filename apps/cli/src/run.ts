import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import {
  displayLine,
  type LogLine,
  parseStepName,
  parseTag,
  type RecordedRun,
  type Reply,
  type Run,
  replayLaunch,
  runPath,
  runTitle,
  type StepName,
  startRecording,
  stepCount,
  type Tag,
} from "@codual/replay-logs";
import { parseRecordLine, RECORD_HELP } from "./record-line.js";
import { listenForStops, type Stops } from "./stop-signals.js";

const USAGE =
  "Record steps with replay run <tag> --record <name>, or replay them with replay run <tag> --steps <name>.";

/**
 * `replay run <tag> [folder] --record <name>`: launches the app and records the taps, typing and swipes typed in,
 * by what they act on. `--steps <name>` replays them instead. Either way, the tagged lines are saved as a run.
 */
export async function run(args: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { record: { type: "string" }, steps: { type: "string" } },
  });
  const [tagText, folderText = ".", ...extra] = positionals;
  if (tagText === undefined) throw new Error(`Name the tag to capture. ${USAGE}`);
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const mode = parseMode(values);
  const tag = parseTag(tagText);
  const folder = path.resolve(folderText);
  const stops = listenForStops();
  try {
    switch (mode.kind) {
      case "record":
        await record(folder, tag, mode.name, stops);
        break;
      case "replay":
        await replay(folder, tag, mode.name, stops);
        break;
    }
  } finally {
    stops.dispose();
  }
}

/** Whether to record steps or replay them: exactly one of `--record` and `--steps` says which, and names them. */
type Mode = { kind: "record"; name: StepName } | { kind: "replay"; name: StepName };

function parseMode({ record, steps }: { record?: string | undefined; steps?: string | undefined }): Mode {
  if (record !== undefined && steps === undefined) return { kind: "record", name: parseStepName(record) };
  if (steps !== undefined && record === undefined) return { kind: "replay", name: parseStepName(steps) };
  throw new Error(USAGE);
}

const captureOptions = (stops: Stops) => ({
  signal: stops.stop,
  hurry: stops.hurry,
  onLine: (line: LogLine) => process.stdout.write(`${displayLine(line)}\n`),
  onStatus: (text: string) => process.stderr.write(`${text}\n`),
});

async function replay(folder: string, tag: Tag, name: StepName, stops: Stops): Promise<void> {
  const { run, result } = await replayLaunch(folder, tag, name, captureOptions(stops));
  writeRun(folder, run);
  if (result.kind === "failed") process.exitCode = 1;
}

async function record(folder: string, tag: Tag, name: StepName, stops: Stops): Promise<void> {
  const session = startRecording(folder, tag, name, captureOptions(stops));
  process.stderr.write(`${RECORD_HELP}\n`);
  show(await session.send({ kind: "screen" }));
  const input = createInterface({ input: process.stdin, output: process.stderr, prompt: "replay> " });
  // A terminal hands Ctrl+C to the line reader rather than the process.
  input.on("SIGINT", stops.interrupt);
  void session.ended.catch(() => undefined).finally(() => input.close());
  // Lines piped in need no prompt between them.
  const prompt = () => {
    if (process.stdin.isTTY) input.prompt();
  };
  prompt();
  for await (const line of input) {
    const parsed = parseRecordLine(line);
    if (parsed.ok && parsed.command.kind === "done") break;
    if (line.trim() !== "")
      show(parsed.ok ? await session.send(parsed.command) : { ok: false, error: parsed.error });
    input.prompt();
  }
  input.close();
  writeRecorded(folder, name, await session.finish());
}

function show(reply: Reply): void {
  if (reply.ok) process.stdout.write(`${reply.text}\n`);
  else process.stderr.write(`${reply.error}\n`);
}

function writeRecorded(folder: string, name: StepName, { run, saved, cutShort }: RecordedRun): void {
  if (cutShort !== undefined) process.stderr.write(`The recording ended early: ${cutShort}\n`);
  writeRun(folder, run);
  if (saved.kind === "not-saved") {
    process.stderr.write(`${saved.reason}\n`);
    process.exitCode = 1;
    return;
  }
  process.stderr.write(
    `Saved ${stepCount(saved.stepCount)} in ${saved.file}. Replay them with ${replayCommand(run.tag, folder, name)}.\n`,
  );
}

/** The command that replays the steps, run from here, with the folder quoted for the shell when it needs to be. */
export function replayCommand(tag: Tag, folder: string, name: StepName): string {
  const here = path.relative(process.cwd(), folder);
  return `replay run ${tag}${here === "" ? "" : ` ${shellQuote(here)}`} --steps ${name}`;
}

const shellQuote = (text: string) => (/^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);

function writeRun(folder: string, run: Run): void {
  const saved = path.relative(process.cwd(), runPath(folder, run.id));
  process.stderr.write(`\n${[`${runTitle(run)} · saved in ${saved}`, ...run.notes].join("\n")}\n`);
}
