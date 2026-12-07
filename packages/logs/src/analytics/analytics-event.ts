import type { NetworkEntry } from "../network/network-entry.js";

/** One analytics event the app sent, whichever source it was read from. */
export interface AnalyticsEvent {
  name: string;
  /** Its properties as JSON values, personal data hidden. */
  properties: Record<string, unknown>;
  /** When the app sent it, in milliseconds since 1970. */
  sentAt: number;
  /** Where it was read: the request's number in the run, counting from 1, as `replay network` lists it. */
  from: { kind: "request"; request: number };
}

/** What a run saved that events can be read from. */
export interface RunEvidence {
  network: readonly NetworkEntry[];
}

/** The events a source read, oldest first, and one sentence for each thing it couldn't read. */
export interface EventReading {
  events: AnalyticsEvent[];
  notes: string[];
}

/** Reads events from what a run saved. Each kind of source is an adapter, chosen in `read-events.ts`. */
export interface EventSource {
  read(run: RunEvidence): EventReading;
}
