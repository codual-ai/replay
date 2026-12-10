import type { Drive } from "../app-screen.js";
import { type AppRun, appOutcome, savedOutcome } from "../crash/app-outcome.js";
import { networkCaptureFor } from "../network/capture-for-device.js";
import { recordNetwork } from "../network/network-recording.js";
import { replayRunner } from "../replay-runner.js";
import type { Run } from "../runs.js";
import { runScreenshots } from "../screenshots/run-screenshots.js";
import { readSettings } from "../settings/project-settings.js";
import type { Tag } from "../tag.js";
import { timeoutSignal } from "../timeout-signal.js";
import { anySignal, whenAborted } from "./abort-signals.js";
import {
  type CaptureContext,
  type Captured,
  type Capturing,
  captureLaunch,
  type Launched,
} from "./capture-launch.js";
import { collectLines } from "./collect-lines.js";
import type { RecordOptions } from "./record-options.js";
import { type EndingApp, sendQueuedRequests } from "./send-queued-requests.js";
import { startUnifiedLog } from "./unified-log-stream.js";

/**
 * Builds the app in `folder`, launches it on Replay's own simulator and saves the lines holding `tag`, from both its
 * printed output and the unified log, until the app exits, `seconds` pass or `signal` aborts.
 */
export async function recordLaunch(folder: string, tag: Tag, options: RecordOptions = {}): Promise<Run> {
  const untilEnd = async ({ signal }: CaptureContext): Promise<Captured<undefined>> => {
    const timeUp = options.seconds === undefined ? undefined : timeoutSignal(options.seconds * 1000);
    await whenAborted(anySignal(signal, timeUp));
    return { result: undefined, ending: timeUp?.aborted && !signal.aborted ? "timed-out" : "stopped" };
  };
  const { run } = await launchAndCapture(folder, tag, untilEnd, options);
  return run;
}

/** A run whose capture lasted as long as a drive of the app, and what the drive returned. */
export interface DrivenRun<T> {
  run: Run;
  result: T;
}

/**
 * Like `recordLaunch`, but captures while `drive` reads and drives the app's screen through the UI-test helper,
 * until the drive is done; the app exiting or `signal` aborting aborts the drive's signal, and its result is kept.
 */
export function driveLaunch<T>(
  folder: string,
  tag: Tag,
  drive: Drive<T>,
  options: Omit<RecordOptions, "seconds"> = {},
): Promise<DrivenRun<T>> {
  const driving = async (context: CaptureContext): Promise<Captured<T>> => ({
    result: await driveWithHelper(context, drive),
    ending: "stopped",
  });
  return launchAndCapture(folder, tag, driving, options);
}

async function launchAndCapture<T>(
  folder: string,
  tag: Tag,
  capturing: Capturing<T>,
  options: RecordOptions,
): Promise<DrivenRun<T>> {
  const { signal, onStatus } = options;
  const settings = await readSettings(folder);
  const runner = replayRunner();
  const app = await runner.findApp(folder, signal, { projectFolder: settings.iosFolder });
  const simulator = await runner.openSimulator(signal);
  try {
    onStatus?.(`Building ${app.scheme}…`);
    const built = await simulator.build(app, signal);
    onStatus?.(`Launching it on ${runner.simulatorName}…`);
    await simulator.boot(signal);
    await simulator.show(signal);
    await simulator.install(built, signal);
    const screenshots = runScreenshots(simulator, options);
    const lines = collectLines({
      ...options,
      onLine: (line) => {
        screenshots.tagLogged();
        options.onLine?.(line);
      },
    });
    const capture = networkCaptureFor("ios-simulator", { isOnForRun: options.network !== false, settings });
    const network = recordNetwork(capture, { ...options, hideFields: settings.hideFields, note: lines.note });
    const log = await startUnifiedLog(simulator.udid, tag, lines.add, signal);
    let launched: Launched<T>;
    try {
      const environment = await network.start(signal);
      // Analytics libraries queue events and send them later, at the latest when the app leaves the screen.
      const endingApp: EndingApp = {
        sendToBackground: (signal) => simulator.sendToBackground(signal),
        readActivity: () => network.readActivity(),
      };
      const beforeQuit =
        settings.analytics === undefined
          ? undefined
          : (signal: AbortSignal) => sendQueuedRequests(endingApp, lines.note, signal);
      launched = await captureLaunch(
        { simulator, bundleId: built.bundleId, environment, tag, log, lines, screenshots, beforeQuit },
        capturing,
        options,
      );
    } finally {
      await network.stop();
      await log.stop(options.hurry);
    }
    const { result, ...ended } = launched;
    const appRun: AppRun = {
      ...ended,
      exitedAt: Date.now(),
      udid: simulator.udid,
      bundleId: built.bundleId,
      appPath: built.appPath,
    };
    // A stop that ended capturing still lets the crash be checked; a stop during the check, or hurrying, ends it.
    const checkSignal = signal?.aborted ? options.hurry : anySignal(signal, options.hurry);
    const outcome = await appOutcome(appRun, { signal: checkSignal, onStatus });
    const run = await lines.save(folder, tag, (id) => savedOutcome(folder, id, outcome));
    await screenshots.save(folder, run.id);
    await network.save(folder, run.id);
    return { run, result };
  } finally {
    await simulator.release();
  }
}

/** Starts the UI-test helper against the launched app for the drive, and stops it however the drive ends. */
async function driveWithHelper<T>(
  { simulator, bundleId, signal, lines, screenshots }: CaptureContext,
  drive: Drive<T>,
) {
  const helper = await simulator.startHelper(bundleId, signal);
  const app = {
    screen: helper,
    screenshot: (file: string) => screenshots.screenshot(file, signal),
    pauseScreenshots: screenshots.pause,
    note: lines.note,
  };
  let result: T;
  try {
    result = await drive(app, signal);
  } catch (error) {
    // The drive's failure says more than a stop that failed after it.
    await helper.stop().catch(() => undefined);
    throw error;
  }
  await helper.stop();
  return result;
}
