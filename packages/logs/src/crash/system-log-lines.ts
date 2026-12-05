import { z } from "zod";
import { cleanText } from "../lines.js";
import { toolOutput } from "../tool-output.js";
import { appLogMessage, appLogPredicate } from "./app-log-event.js";
import { redacted } from "./redacted.js";

/** One process that has ended, and how many of its last system log lines to give. */
export interface SystemLogRequest {
  udid: string;
  /** The launched process, as `simctl launch` names it. */
  pid: number;
  /** From launch to exit, in milliseconds since 1970. */
  launchedAt: number;
  exitedAt: number;
  /** At most this many lines; 20 unless given. */
  limit?: number | undefined;
}

const DEFAULT_LIMIT = 20;
const LOG_TIMEOUT_MS = 5_000;
const time = z.number().nonnegative();
// The udid is an argument to simctl and the pid goes inside a log query: neither may carry syntax.
const requestSchema = z
  .object({
    udid: z.string().regex(/^\w[\w-]*$/),
    pid: z.number().int().positive(),
    launchedAt: time,
    exitedAt: time,
    limit: z.number().int().positive().optional(),
  })
  .refine((request) => request.launchedAt <= request.exitedAt, { path: ["exitedAt"] });

/**
 * The last lines process `pid` wrote to the simulator's system log between launch and exit, oldest first and at
 * most `limit`: its own `Logger`, `os_log` and `NSLog` lines and Swift's runtime messages, such as `Fatal error:
 * Index out of range`, without the system frameworks' lines. Each goes through {@link redacted}; a value the
 * system log hid reads `<private>`, as Apple writes it. `Logger.debug` lines appear only when the simulator keeps them.
 *
 * Reading the log takes at most 5 seconds. Gives `[]` when the log can't be read in time. Rejects only for a
 * request that isn't valid, such as a `pid` that isn't a positive whole number or an exit before the launch.
 */
export async function lastSystemLogLines(request: SystemLogRequest): Promise<string[]> {
  const { udid, pid, launchedAt, exitedAt, limit = DEFAULT_LIMIT } = validRequest(request);
  const args = [
    ...["simctl", "spawn", udid, "log", "show", "--style", "ndjson", "--info", "--debug"],
    ...["--start", `@${Math.floor(launchedAt / 1000)}`, "--end", `@${Math.ceil(exitedAt / 1000)}`],
    ...["--predicate", appLogPredicate(pid)],
  ];
  const isWanted = (raw: string) => appLogMessage(raw, pid) !== undefined;
  let output: string[];
  try {
    output = await toolOutput("xcrun", args, { timeoutMs: LOG_TIMEOUT_MS, keep: "last", isWanted });
  } catch {
    return [];
  }
  const messages = output.flatMap((raw) => appLogMessage(raw, pid) ?? []);
  return messages.slice(-limit).map((message) => redacted(cleanText(message)));
}

function validRequest(request: SystemLogRequest): SystemLogRequest {
  const parsed = requestSchema.safeParse(request);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.join(".") || "value";
  throw new Error(`The system log can't be read: the request's ${field} isn't valid.`);
}
