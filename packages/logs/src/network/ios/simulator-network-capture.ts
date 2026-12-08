import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { hasCode } from "../../has-code.js";
import { parseJson } from "../../json.js";
import { decodeEntry } from "../decode-body.js";
import { parseEntries, readJsonLines } from "../entries-file.js";
import {
  NETWORK_UNAVAILABLE,
  type NetworkActivity,
  type NetworkReading,
  type StartNetworkCapture,
} from "../network-capture.js";
import { capturedEntrySchema } from "../network-entry.js";
import { netlogLibrary } from "./build-netlog.js";

/**
 * Records the requests of the app launched on the simulator: the app loads Replay's library, which writes each of
 * its HTTP(S) requests to a file on this Mac. Only that app loads it; nothing else on the simulator changes.
 */
export const startSimulatorNetworkCapture: StartNetworkCapture = async (signal) => {
  const library = await netlogLibrary(signal);
  const scratch = await mkdtemp(path.join(tmpdir(), "replay-network-"));
  const file = path.join(scratch, "network.jsonl");
  const activityFile = path.join(scratch, "activity.json");
  return {
    environment: {
      DYLD_INSERT_LIBRARIES: library,
      CODUAL_REPLAY_NETLOG: file,
      CODUAL_REPLAY_NETLOG_ACTIVITY: activityFile,
    },
    readActivity: () => readActivity(activityFile),
    stop: async () => {
      try {
        return await readEntries(file);
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    },
  };
};

const activitySchema = z.object({ inFlight: z.number().int().nonnegative(), changedAt: z.number() });

/** What the library last wrote of the app's requests under way; `unseen` before the app has loaded it. */
async function readActivity(file: string): Promise<NetworkActivity> {
  const text = await readFile(file, "utf8").catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
  if (text === undefined) return { kind: "unseen" };
  const activity = activitySchema.safeParse(parseJson(text));
  if (!activity.success) throw new Error("Couldn't read which of the app's requests are under way.");
  return { kind: "watched", ...activity.data };
}

/** The library's first line: whether it could watch the app's requests on this iOS. */
const statusSchema = z.object({ netlog: z.enum(["watching", "unsupported"]) });

const UNSUPPORTED = `${NETWORK_UNAVAILABLE} this iOS version isn't supported yet.`;
const NOT_LOADED = `${NETWORK_UNAVAILABLE} the app didn't load Replay's network library.`;

async function readEntries(file: string): Promise<NetworkReading> {
  const [first = "", ...rest] = (await readJsonLines(file)) ?? [];
  const status = statusSchema.safeParse(parseJson(first));
  if (!status.success) return { kind: "unavailable", reason: NOT_LOADED };
  if (status.data.netlog === "unsupported") return { kind: "unavailable", reason: UNSUPPORTED };
  const { entries, unreadable } = parseEntries(rest, capturedEntrySchema);
  const notes = unreadable === 0 ? [] : [`${unreadable} recorded requests couldn't be read.`];
  return { kind: "recorded", entries: await Promise.all(entries.map(decodeEntry)), notes };
}
