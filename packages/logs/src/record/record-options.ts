import type { LogLine } from "../lines.js";

export interface RecordOptions {
  /** Called with each tagged line as it arrives, so in arrival order; the saved run is in time order. */
  onLine?: (line: LogLine) => void;
  /** Called with what Replay is doing, for the user waiting. */
  onStatus?: (text: string) => void;
  /** Ends the capture early; the lines so far are still saved. Before capturing starts, it stops the run instead. */
  signal?: AbortSignal;
  /** Ends the capture after this long; without it, capturing goes on until the app exits or `signal` aborts. */
  seconds?: number;
  /** Cuts stopping short: the log isn't waited for and tools are killed at once. The run is still saved. */
  hurry?: AbortSignal;
  /** Values, such as a token, written as `[secret]` in the app's saved requests. */
  secrets?: readonly string[];
  /** False records none of the app's requests in this run, whatever `replay.json` says. */
  network?: boolean;
}
