import { z } from "zod";
import { parseJson } from "../json.js";

const eventSchema = z.object({
  eventMessage: z.string(),
  processID: z.number(),
  senderImagePath: z.string(),
  subsystem: z.string(),
});
type LogEvent = z.infer<typeof eventSchema>;

// Lines that `NSLog` writes and Swift's runtime messages, such as `Fatal error: Index out of range`, come from
// these system libraries with no subsystem; the libraries' own lines name one.
const RUNTIME_SENDERS = ["/Foundation.framework/Foundation", "/libswiftCore.dylib"];
const IN_AN_APP = ".app/";

/**
 * Narrows a `log show` query to process `pid` and the senders whose lines can be the app's own; `appLogMessage`
 * then keeps only those. `pid` goes in as it is, so the caller checks it first.
 */
export function appLogPredicate(pid: number): string {
  const senders = [
    `senderImagePath CONTAINS "${IN_AN_APP}"`,
    ...RUNTIME_SENDERS.map((sender) => `senderImagePath ENDSWITH "${sender}"`),
  ];
  return `processIdentifier == ${pid} AND (${senders.join(" OR ")})`;
}

/**
 * The message of a `log show --style ndjson` line, if process `pid` wrote it itself: from code in its `.app`
 * (its `Logger` and `os_log` lines), through `NSLog`, or from Swift's runtime. Undefined for any other line.
 */
export function appLogMessage(raw: string, pid: number): string | undefined {
  const event = eventSchema.safeParse(parseJson(raw)).data;
  if (event === undefined || event.processID !== pid) return undefined;
  return isWrittenByApp(event) ? event.eventMessage : undefined;
}

function isWrittenByApp({ senderImagePath, subsystem }: LogEvent): boolean {
  if (senderImagePath.includes(IN_AN_APP)) return true;
  return subsystem === "" && RUNTIME_SENDERS.some((sender) => senderImagePath.endsWith(sender));
}
