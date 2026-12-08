import type { NetworkEntry } from "./network-entry.js";

/** How a run's notes about its requests start, so they can be found and shown with the requests. */
export const NETWORK_NOTE = "Network log";

/** How the note starts when a run's requests couldn't be recorded at all. */
export const NETWORK_UNAVAILABLE = `${NETWORK_NOTE} unavailable:`;

/**
 * What a capture recorded, oldest first, and what went wrong while recording; or, when it couldn't watch the app at
 * all, why, in one sentence for the run's notes.
 */
export type NetworkReading =
  | { kind: "recorded"; entries: NetworkEntry[]; notes: string[] }
  | { kind: "unavailable"; reason: string };

/**
 * How many of the app's requests are under way, and when that last changed (a request started or finished), in ms
 * since 1970; `unseen` when the capture is off or hasn't started watching the app yet.
 */
export type NetworkActivity = { kind: "unseen" } | { kind: "watched"; inFlight: number; changedAt: number };

/**
 * Records the requests of one app Replay launches. Each platform has its own way in: some need the app launched
 * with `environment`, others watch from outside and leave it empty.
 */
export interface NetworkCapture {
  environment: Readonly<Record<string, string>>;
  /** While recording: what the app's requests are doing now. */
  readActivity(): Promise<NetworkActivity>;
  /** Ends recording, once the app has quit, and cleans up. */
  stop(): Promise<NetworkReading>;
}

export type StartNetworkCapture = (signal?: AbortSignal) => Promise<NetworkCapture>;
