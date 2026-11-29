import { cleanText, type LogLine } from "./lines.js";
import { hasTag, type Tag } from "./tag.js";

// NSLog also writes each message to stderr as `2026-11-29 04:27:19.869 App[34138:59101882] message`. The unified log
// has the same message with its exact time, so the stderr copy is left out rather than kept twice.
const NSLOG_ECHO = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [^[\n]+\[\d+:[0-9a-f]+\] /;

const TRAILING_RETURN = /\r$/;

/** A line the app printed, if it holds the tag; its time is when Replay read it, so it is marked estimated. */
export function appOutputLine(raw: string, tag: Tag, now: number): LogLine | undefined {
  const text = raw.replace(TRAILING_RETURN, "");
  if (!hasTag(text, tag) || NSLOG_ECHO.test(text)) return undefined;
  return { time: now, isTimeEstimated: true, source: "print", text: cleanText(text) };
}
