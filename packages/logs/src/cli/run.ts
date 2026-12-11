import path from "node:path";
import { createInterface } from "node:readline";
import { createInterface as createQuestions } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  displayLine,
  type LogLine,
  parseStepName,
  parseTag,
  type RecordedRun,
  type Reply,
  replayLaunch,
  SIGN_IN_PROMPT,
  type StepName,
  startRecording,
  stepCount,
  type Tag,
} from "../index.js";
import { resolveAppFolder } from "./app-folder.js";
import { parseRecordLine, RECORD_HELP } from "./record-line.js";
import { writeSavedRun } from "./saved-run.js";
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
    allowNegative: true,
    options: {
      record: { type: "string" },
      steps: { type: "string" },
      network: { type: "boolean", default: true },
    },
  });
  const [tagText, folderText, ...extra] = positionals;
  if (tagText === undefined) throw new Error(`Name the tag to capture. ${USAGE}`);
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const mode = parseMode(values);
  const tag = parseTag(tagText);
  const folder = await resolveAppFolder(folderText);
  const stops = listenForStops();
  try {
    switch (mode.kind) {
      case "record":
        await record(folder, tag, mode.name, captureOptions(stops, values.network), stops);
        break;
      case "replay":
        await replay(folder, tag, mode.name, captureOptions(stops, values.network), stops);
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

type CaptureOptions = ReturnType<typeof captureOptions>;

const captureOptions = (stops: Stops, network: boolean) => ({
  network,
  signal: stops.stop,
  hurry: stops.hurry,
  onLine: (line: LogLine) => process.stdout.write(`${displayLine(line)}\n`),
  onStatus: (text: string) => process.stderr.write(`${text}\n`),
});

async function replay(
  folder: string,
  tag: Tag,
  name: StepName,
  options: CaptureOptions,
  stops: Stops,
): Promise<void> {
  const { run, result } = await replayLaunch(folder, tag, name, {
    ...options,
    waitForSignIn: process.stdin.isTTY
      ? (question, signal) => waitForEnter(question, signal ?? stops.stop, stops)
      : undefined,
  });
  writeSavedRun(folder, run);
  if (result.kind === "failed") process.exitCode = 1;
}

/** Asks the question and waits for Enter; Ctrl+C, or the app exiting, stops the wait instead. */
async function waitForEnter(question: string, signal: AbortSignal, stops: Stops): Promise<void> {
  const input = createQuestions({ input: process.stdin, output: process.stderr });
  // A terminal hands Ctrl+C to the line reader rather than the process.
  input.on("SIGINT", stops.interrupt);
  try {
    await input.question(question, { signal });
  } finally {
    input.close();
  }
}

async function record(
  folder: string,
  tag: Tag,
  name: StepName,
  options: CaptureOptions,
  stops: Stops,
): Promise<void> {
  const session = startRecording(folder, tag, name, options);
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
  let isSigningIn = false;
  for await (const line of input) {
    // Whatever is typed once the user has signed in on the simulator ends the sign-in.
    if (isSigningIn) {
      isSigningIn = false;
      show(await session.send({ kind: "password" }));
      input.prompt();
      continue;
    }
    const parsed = parseRecordLine(line);
    if (parsed.ok && parsed.command.kind === "done") break;
    if (parsed.ok && parsed.command.kind === "sign-in") {
      const reply = await session.send(parsed.command);
      isSigningIn = reply.ok;
      if (reply.ok) process.stderr.write(SIGN_IN_PROMPT);
      else show(reply);
      continue;
    }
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
  writeSavedRun(folder, run);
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
  if (tag.startsWith("-")) {
    return `replay run --steps ${name} -- ${tag}${here === "" ? "" : ` ${shellQuote(here)}`}`;
  }
  return `replay run ${tag}${here === "" ? "" : ` ${shellQuote(here)}`} --steps ${name}`;
}

const shellQuote = (text: string) => (/^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);
