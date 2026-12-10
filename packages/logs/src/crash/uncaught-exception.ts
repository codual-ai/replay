import { z } from "zod";
import { parseJson } from "../json.js";
import { cleanText } from "../lines.js";
import { toolOutput } from "../tool-output.js";
import { redacted } from "./redacted.js";

/** A process that has ended: from launch to exit, in milliseconds since 1970. */
interface EndedProcess {
  udid: string;
  pid: number;
  launchedAt: number;
  exitedAt: number;
}

const LOG_TIMEOUT_MS = 5_000;
// What the system logs as an exception nothing caught ends the app: `*** Terminating app due to uncaught exception
// 'NSRangeException', reason: '*** -[__NSArrayM objectAtIndex:]: index 5 beyond bounds [0 .. 2]'`, then its stack.
const TERMINATING = "*** Terminating app due to uncaught exception";
// The system library that writes it, so a line the app logs with the same words isn't taken for it.
const SENDER = "/CoreFoundation.framework/CoreFoundation";
const REASON_START = ", reason: '";
const REASON_END = "'\n*** First throw call stack";
// A JavaScript error's reason goes on with its stack after this.
const STACK_START = ", stack:";

const eventSchema = z.object({ eventMessage: z.string() });

/**
 * Why an exception nothing caught ended process `pid`, as the simulator's log says: the reason's first line, such as
 * `*** -[__NSArrayM objectAtIndex:]: index 5 beyond bounds [0 .. 2]` or a JavaScript error's `Error: boom`.
 * Undefined when the log names none, or can't be read within 5 seconds. `udid` and `pid` go in the log query as they
 * are, so the caller checks them first.
 */
export async function uncaughtExceptionReason(
  { udid, pid, launchedAt, exitedAt }: EndedProcess,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const args = [
    ...["simctl", "spawn", udid, "log", "show", "--style", "ndjson"],
    ...["--start", `@${Math.floor(launchedAt / 1000)}`, "--end", `@${Math.ceil(exitedAt / 1000)}`],
    ...[
      "--predicate",
      `processIdentifier == ${pid} AND senderImagePath ENDSWITH "${SENDER}" AND eventMessage BEGINSWITH "${TERMINATING}"`,
    ],
  ];
  let lines: string[];
  try {
    lines = await toolOutput("xcrun", args, { timeoutMs: LOG_TIMEOUT_MS, signal });
  } catch {
    return undefined;
  }
  // The last one, should an exception be reported more than once on the way out.
  const reasons = lines.flatMap((line) => {
    const message = messageOf(line);
    return message?.startsWith(TERMINATING) ? (reasonIn(message) ?? []) : [];
  });
  return reasons.at(-1);
}

const messageOf = (line: string) => eventSchema.safeParse(parseJson(line)).data?.eventMessage;

/** The reason's first line, without a JavaScript stack after it; undefined when there's none, or it's empty. */
export function reasonIn(message: string): string | undefined {
  const quoted = quotedReason(message);
  if (quoted === undefined) return undefined;
  const [firstLine = "", ...moreLines] = quoted.split("\n");
  const hasStack = moreLines.length > 0 && firstLine.endsWith(STACK_START);
  const reason = (hasStack ? firstLine.slice(0, -STACK_START.length) : firstLine).trim();
  return reason === "" ? undefined : redacted(cleanText(reason));
}

/**
 * The text inside the reason's quotes: up to the quote before the stack the system adds, or else the message's
 * closing quote. Undefined when the message names no reason, or was cut before the reason's closing quote.
 */
function quotedReason(message: string): string | undefined {
  const stackAt = message.indexOf(REASON_END);
  const quoted = stackAt === -1 ? withoutClosingQuote(message.trimEnd()) : message.slice(0, stackAt);
  // The exception's name, before the reason, can hold these words too, as a JavaScript error's message does.
  const start = quoted?.lastIndexOf(REASON_START) ?? -1;
  return start === -1 ? undefined : quoted?.slice(start + REASON_START.length);
}

const withoutClosingQuote = (text: string) => (text.endsWith("'") ? text.slice(0, -1) : undefined);
