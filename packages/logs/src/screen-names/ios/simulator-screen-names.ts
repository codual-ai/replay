import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { hasCode } from "../../has-code.js";
import { simulatorLibrary } from "../../simulator-library.js";
import { toolOutput } from "../../tool-output.js";

const SCREEN_NAMES = {
  source: fileURLToPath(new URL("./screen-names.m", import.meta.url)),
  name: "screen-names/screen-names",
  frameworks: ["UIKit", "Foundation"],
};
/** How long the app gets to answer: it answers in well under a second unless its main thread is busy. */
const ANSWER_WAIT_MS = 3_000;
const READ_EVERY_MS = 50;
const POST_TIMEOUT_MS = 10_000;
// The device id is an argument to simctl: it may not carry syntax.
const DEVICE_ID = /^\w[\w-]*$/;

/** Asks the app Replay launches on the simulator which view controllers it shows. */
export interface ScreenNames {
  /** What to launch the app with; `launchEnvironment` adds other libraries' variables. */
  environment: Readonly<Record<string, string>>;
  /**
   * The app's view controllers now, as UIKit's `_printHierarchy` lists them, from the window's root down; undefined
   * when the app doesn't answer in time, as when it was launched without `environment` or is busy.
   */
  ask(deviceId: string, signal?: AbortSignal): Promise<string | undefined>;
  /** Removes the files the app answers in, once it has quit. */
  stop(): Promise<void>;
}

/** Builds the library the app loads to answer, and gives the variables to launch the app with. */
export async function startScreenNames(signal?: AbortSignal): Promise<ScreenNames> {
  const library = await simulatorLibrary(SCREEN_NAMES, signal);
  const scratch = await mkdtemp(path.join(tmpdir(), "replay-screen-names-"));
  const file = path.join(scratch, "screens.txt");
  const notification = `ai.codual.replay.screens.${randomUUID()}`;
  let asking: Promise<unknown> = Promise.resolve();
  const askApp = async (deviceId: string, askSignal?: AbortSignal) => {
    if (!DEVICE_ID.test(deviceId)) throw new Error(`The device id ${JSON.stringify(deviceId)} isn't valid.`);
    // An answer left from an earlier ask would read as this one's.
    await rm(file, { force: true });
    try {
      await toolOutput("xcrun", ["simctl", "notify_post", deviceId, notification], {
        timeoutMs: POST_TIMEOUT_MS,
        signal: askSignal,
      });
      return await answer(file, askSignal);
    } finally {
      await rm(file, { force: true });
    }
  };
  return {
    environment: {
      DYLD_INSERT_LIBRARIES: library,
      CODUAL_REPLAY_SCREENS: file,
      CODUAL_REPLAY_SCREENS_ASK: notification,
    },
    ask: (deviceId, askSignal) => {
      // One at a time: each ask clears the file the app answers in.
      const asked = asking.then(() => askApp(deviceId, askSignal));
      asking = asked.catch(() => undefined);
      return asked;
    },
    stop: () => rm(scratch, { recursive: true, force: true }),
  };
}

/** The file's text once the app has written it; undefined when it hasn't after `ANSWER_WAIT_MS`. */
async function answer(file: string, signal?: AbortSignal): Promise<string | undefined> {
  const deadline = Date.now() + ANSWER_WAIT_MS;
  while (Date.now() < deadline) {
    const text = await readFile(file, "utf8").catch((error: unknown) => {
      if (hasCode(error, "ENOENT")) return undefined;
      throw error;
    });
    if (text !== undefined) return text;
    await sleep(READ_EVERY_MS, undefined, { signal });
  }
  return undefined;
}
