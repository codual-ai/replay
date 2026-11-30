import { z } from "zod";
import { parseJson } from "./json.js";
import { cleanText, type LogLine } from "./lines.js";
import { hasTag, type Tag } from "./tag.js";

const eventSchema = z.object({ eventMessage: z.string(), timestamp: z.string() });
// `log stream --style ndjson` writes times like 2026-11-29 04:26:44.414000-0800, and crash reports like
// 2026-11-29 04:26:44.41 -0800.
const LOG_TIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,3})\d*)? ?([+-]\d{2}):?(\d{2})$/;

/** A unified log event as a line, if it is one and holds the tag. Banners and other text lines are not events. */
export function unifiedLogLine(raw: string, tag: Tag, now: number): LogLine | undefined {
  if (!raw.startsWith("{")) return undefined;
  const event = eventSchema.safeParse(parseJson(raw));
  if (!event.success || !hasTag(event.data.eventMessage, tag)) return undefined;
  const text = cleanText(event.data.eventMessage);
  const time = parseLogTime(event.data.timestamp);
  return time === undefined
    ? { time: now, isTimeEstimated: true, source: "log", text }
    : { time, source: "log", text };
}

/** The time in milliseconds since 1970; undefined when the log wrote it in another form. */
export function parseLogTime(text: string): number | undefined {
  const parts = LOG_TIME.exec(text);
  if (parts === null) return undefined;
  const [, day, time, fraction = "", offsetHours, offsetMinutes] = parts;
  const milliseconds = fraction.padEnd(3, "0");
  const parsed = Date.parse(`${day}T${time}.${milliseconds}${offsetHours}:${offsetMinutes}`);
  return Number.isNaN(parsed) ? undefined : parsed;
}
