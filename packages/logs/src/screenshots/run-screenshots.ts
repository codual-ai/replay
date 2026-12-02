import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Simulator } from "@codual/runner";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { errorText } from "../error-text.js";
import { shrinkToWidth } from "./layout.js";
import { encodePng, readPngFile } from "./png.js";

/** When a run's screenshot is taken: once its tag first logs, or as the run ends. */
export const MOMENTS = ["first-log", "end"] as const;
export type Moment = (typeof MOMENTS)[number];

/** What a moment is, in words. */
export const MOMENT_TEXT: Record<Moment, string> = {
  "first-log": "the first tagged log",
  end: "the end of the run",
};

/** Saved screenshots are scaled down to at most this wide, so a run's two stay small. */
const MAX_WIDTH = 400;

const runSubfolder = (id: number) => path.join("runs", String(id));

/** Where a run's screenshot of a moment is saved, relative to the app's folder. */
export const screenshotFile = (id: number, moment: Moment) =>
  path.join(".replay", runSubfolder(id), `${moment}.png`);

export type RunScreenshots = ReturnType<typeof runScreenshots>;

/**
 * Takes a run's screenshots of Replay's own simulator, each once its screen has settled, and keeps them in memory,
 * scaled down, until the run is saved and has its number. A screenshot that fails is reported, and the run goes on.
 */
export function runScreenshots(
  simulator: Pick<Simulator, "screenshot">,
  { hurry, onStatus }: { hurry?: AbortSignal | undefined; onStatus?: ((text: string) => void) | undefined },
) {
  const stopped = new AbortController();
  const ownSignal = hurry === undefined ? stopped.signal : AbortSignal.any([hurry, stopped.signal]);
  // The runner captures through one file per process, so two screenshots at once would clash.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = (file: string, signal?: AbortSignal) => {
    const next = queue.then(() => simulator.screenshot(file, signal));
    queue = next.catch(() => undefined);
    return next;
  };
  let pauses = 0;
  const taken = new Map<Moment, Promise<Buffer | undefined>>();
  // A moment that comes while paused is skipped: the first log's is taken at the next log after.
  const take = (moment: Moment) => {
    if (taken.has(moment) || ownSignal.aborted || pauses > 0) return;
    const taking = capture(inTurn, ownSignal).catch((error: unknown) => {
      if (!ownSignal.aborted)
        onStatus?.(`Couldn't take the screenshot at ${MOMENT_TEXT[moment]}: ${errorText(error)}`);
      return undefined;
    });
    taken.set(moment, taking);
  };
  return {
    /** Takes any screenshot of the run, such as a failed step's, one at a time with the run's own. */
    screenshot: (file: string, signal?: AbortSignal) =>
      pauses > 0
        ? Promise.reject(new Error("no screenshots are taken while you sign in."))
        : inTurn(file, signal),
    /** Takes the first-log screenshot the first time it's called. */
    tagLogged: () => take("first-log"),
    /** Takes the end screenshot, then waits for every screenshot to be done. */
    takeEnd: async () => {
      take("end");
      await Promise.all(taken.values());
    },
    /**
     * Takes no screenshots, once those being taken are done, until the returned `resume` is called: a password may
     * show while the person signs in. Never resumed, as when the run stops meanwhile, it takes no end screenshot.
     */
    pause: async (): Promise<() => void> => {
      pauses++;
      await Promise.all([queue, ...taken.values()]);
      let isPaused = true;
      return () => {
        if (isPaused) pauses--;
        isPaused = false;
      };
    },
    /** Stops any screenshot being taken, and takes no more, as the app quits; waits for them to clean up. */
    stop: async () => {
      stopped.abort();
      await Promise.all(taken.values());
    },
    /** Saves the screenshots taken as `.replay/runs/<id>/<moment>.png`. */
    save: async (folder: string, id: number) => {
      const screenshots = await Promise.all(
        MOMENTS.map(async (moment) => ({ moment, png: await taken.get(moment) })),
      );
      await saveScreenshots(folder, id, screenshots).catch((error: unknown) =>
        onStatus?.(`Couldn't save the run's screenshots: ${errorText(error)}`),
      );
    },
  };
}

async function capture(screenshot: Simulator["screenshot"], signal: AbortSignal): Promise<Buffer> {
  const scratch = await mkdtemp(path.join(tmpdir(), "replay-screenshot-"));
  try {
    const file = path.join(scratch, "screen.png");
    await screenshot(file, signal);
    return encodePng(shrinkToWidth(await readPngFile(file), MAX_WIDTH));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function saveScreenshots(
  folder: string,
  id: number,
  screenshots: readonly { moment: Moment; png: Buffer | undefined }[],
): Promise<void> {
  const runFolder = await replaySubfolderInside(folder, runSubfolder(id));
  for (const { moment, png } of screenshots) {
    const file = path.join(runFolder, `${moment}.png`);
    // A link, or a screenshot left by an earlier run of this number, would otherwise stay in its place.
    await rm(file, { force: true });
    if (png !== undefined) await writeFile(file, png, { flag: "wx" });
  }
}
