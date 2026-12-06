import { errorText } from "../error-text.js";
import type { NetworkCapture, StartNetworkCapture } from "./network-capture.js";
import type { NetworkEntry } from "./network-entry.js";
import { saveNetwork } from "./network-file.js";

/** A run keeps at most this many requests, the first; the iOS library (`ios/netlog.m`) writes one more. */
const MAX_ENTRIES = 2_000;

interface RecordingOptions {
  /** Adds a note to the run, saved with it. */
  note: (text: string) => void;
  onStatus?: ((text: string) => void) | undefined;
  secrets?: readonly string[] | undefined;
}

/**
 * Records a launched run's requests with `startCapture` and saves them with the run. A capture that can't start or
 * stop leaves a note, and the run goes on without its requests.
 */
export function recordNetwork(
  startCapture: StartNetworkCapture,
  { note, onStatus, secrets = [] }: RecordingOptions,
) {
  let capture: NetworkCapture | undefined;
  let entries: NetworkEntry[] = [];
  return {
    /** Starts recording; returns the variables to launch the app with. */
    start: async (signal?: AbortSignal): Promise<Readonly<Record<string, string>>> => {
      try {
        capture = await startCapture(signal);
        return capture.environment;
      } catch (error) {
        signal?.throwIfAborted();
        note(`Couldn't record the app's requests: ${errorText(error)}`);
        return {};
      }
    },
    /** Ends recording, once the app has quit. */
    stop: async () => {
      const stopping = capture;
      capture = undefined;
      if (stopping === undefined) return;
      try {
        const reading = await stopping.stop();
        if (reading.kind === "unavailable") {
          note(reading.reason);
          return;
        }
        entries = reading.entries.slice(0, MAX_ENTRIES);
        if (reading.entries.length > MAX_ENTRIES)
          note(`Kept the app's first ${MAX_ENTRIES} requests; later ones were left out.`);
        for (const text of reading.notes) note(text);
      } catch (error) {
        note(`Couldn't read the app's requests: ${errorText(error)}`);
      }
    },
    /** Saves the requests with the run, as `.replay/runs/<id>/network.jsonl`. */
    save: (folder: string, id: number) =>
      saveNetwork(folder, id, entries, secrets).catch((error: unknown) =>
        onStatus?.(`Couldn't save the run's requests: ${errorText(error)}`),
      ),
  };
}
