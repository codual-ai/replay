import type { NetworkEntry } from "./network-entry.js";

/**
 * What a capture recorded, oldest first, and what went wrong while recording; or, when it couldn't watch the app at
 * all, why, in one sentence for the run's notes.
 */
export type NetworkReading =
  | { kind: "recorded"; entries: NetworkEntry[]; notes: string[] }
  | { kind: "unavailable"; reason: string };

/**
 * Records the requests of one app Replay launches. Each platform has its own way in: some need the app launched
 * with `environment`, others watch from outside and leave it empty.
 */
export interface NetworkCapture {
  environment: Readonly<Record<string, string>>;
  /** Ends recording, once the app has quit, and cleans up. */
  stop(): Promise<NetworkReading>;
}

export type StartNetworkCapture = (signal?: AbortSignal) => Promise<NetworkCapture>;
