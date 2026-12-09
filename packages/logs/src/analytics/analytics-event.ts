import type { LogLine } from "../lines.js";
import type { NetworkEntry } from "../network/network-entry.js";

/**
 * Where an event was read: a request's number in the run, counting from 1, as `replay network` lists it, or a saved
 * log line's, as the run lists its lines.
 */
export type EventOrigin = { kind: "request"; request: number } | { kind: "line"; line: number };

/** One analytics event the app sent, or logged, whichever source it was read from. */
export interface AnalyticsEvent {
  name: string;
  /** Its properties as JSON values, personal data hidden. */
  properties: Record<string, unknown>;
  /** When the app sent it, or for a log line logged it, in milliseconds since 1970. */
  sentAt: number;
  from: EventOrigin;
}

/** What a run saved that events can be read from. */
export interface RunEvidence {
  network: readonly NetworkEntry[];
  lines: readonly LogLine[];
}

/** `#5` for a request, `line 12` for a log line. */
export const originText = (from: EventOrigin) =>
  from.kind === "request" ? `#${from.request}` : `line ${from.line}`;

/** `request #5`, `requests #5, #6`, `lines 2, 3`, or `from #5, line 2` when both kinds are there. */
export function originsText(origins: readonly EventOrigin[]): string {
  const kinds = new Set(origins.map(({ kind }) => kind));
  if (kinds.size > 1) return `from ${unique(origins.map(originText)).join(", ")}`;
  const numbers = unique(
    origins.map((from) => (from.kind === "request" ? `#${from.request}` : String(from.line))),
  );
  const word = kinds.has("line") ? "line" : "request";
  return `${word}${numbers.length === 1 ? "" : "s"} ${numbers.join(", ")}`;
}

const unique = (texts: readonly string[]) => [...new Set(texts)];

/**
 * A note on reading a run's events: `events-may-be-missing` when what it says could hide events, such as a request
 * that couldn't be read, so a check can't be sure; `properties-may-be-missing` when events were read without their
 * properties, so a check of property values can't be; `info` when it hides nothing, such as the run making no
 * requests.
 */
export interface EventNote {
  kind: "events-may-be-missing" | "properties-may-be-missing" | "info";
  text: string;
}

export const eventsMayBeMissing = (text: string): EventNote => ({ kind: "events-may-be-missing", text });

/** The events a source read, oldest first, and a note for each thing it couldn't read. */
export interface EventReading {
  events: AnalyticsEvent[];
  notes: EventNote[];
}

/** Reads events from what a run saved. Each kind of source is an adapter, chosen in `read-events.ts`. */
export interface EventSource {
  read(run: RunEvidence): EventReading;
}
