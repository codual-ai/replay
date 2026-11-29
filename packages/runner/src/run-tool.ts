// TODO: switch to @codual/runner once it is published. Copied from Constellation's runner; changes: the tool runs
// under Replay's supervisor, so it stops when Replay ends.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { supervisedArgs } from "./supervisor.js";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Runs a command line tool and returns what it printed. A failure names the tool and keeps its last words; a
 * timeout says so; an abort stops the tool and rejects with the signal's reason.
 */
export async function runTool(
  tool: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  try {
    // SIGTERM reaches the supervisor, which stops the tool's whole process group.
    const options = { maxBuffer: MAX_OUTPUT_BYTES, timeout: timeoutMs, killSignal: "SIGTERM" as const };
    const { stdout } = await execFileAsync(
      process.execPath,
      supervisedArgs(tool, args),
      signal === undefined ? options : { ...options, signal },
    );
    return stdout;
  } catch (error) {
    signal?.throwIfAborted();
    const command = `${tool} ${args.slice(0, 2).join(" ")}`;
    if (isTimeout(error))
      throw new Error(`${command} timed out after ${duration(timeoutMs)}.`, { cause: error });
    throw new Error(`${command} failed:\n${lastLines(error)}`, { cause: error });
  }
}

const isTimeout = (error: unknown) => error instanceof Error && "killed" in error && error.killed === true;

const duration = (milliseconds: number) =>
  milliseconds >= 60_000 ? `${milliseconds / 60_000} min` : `${milliseconds / 1000} s`;

const ERROR_LINE = /\berror:/;
const SUMMARY_LINES = 5;

/** The tool's own error lines, or its last words when it printed none. */
function lastLines(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const lines = [outputOf(error, "stdout"), outputOf(error, "stderr")]
    .join("\n")
    .split("\n")
    .filter((line) => line.trim() !== "");
  const errors = lines.filter((line) => ERROR_LINE.test(line));
  const chosen = errors.length > 0 ? errors : lines;
  return chosen.length > 0 ? chosen.slice(-SUMMARY_LINES).join("\n") : error.message;
}

function outputOf(error: Error, stream: "stdout" | "stderr"): string {
  const output: unknown = stream in error ? Reflect.get(error, stream) : undefined;
  return typeof output === "string" ? output : "";
}
