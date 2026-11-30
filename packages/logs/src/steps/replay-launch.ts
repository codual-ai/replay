import { rm } from "node:fs/promises";
import path from "node:path";
import type { DrivenApp } from "../app-screen.js";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { type DrivenRun, driveLaunch, type RecordOptions } from "../record.js";
import type { Tag } from "../tag.js";
import { outcomeText, replaySteps, type Screenshot, type StepsOutcome } from "./replay-steps.js";
import { readSteps, type StepName } from "./step-file.js";

const SCREENSHOTS_FOLDER = "screenshots";

/**
 * Launches the app like `recordLaunch` and replays the named steps on it, capturing the lines holding `tag` until
 * the last step is done or one fails. The run's notes say how the replay went.
 */
export async function replayLaunch(
  folder: string,
  tag: Tag,
  name: StepName,
  options: Omit<RecordOptions, "seconds"> = {},
): Promise<DrivenRun<StepsOutcome>> {
  const steps = await readSteps(folder, name);
  return driveLaunch(
    folder,
    tag,
    async (app, signal) => {
      const screenshot = (step: number) => failureScreenshot(folder, name, step, app);
      const outcome = await replaySteps(app.screen, steps, {
        screenshot,
        signal,
        onStatus: options.onStatus,
      });
      app.note(outcomeText(outcome));
      return outcome;
    },
    options,
  );
}

/** A screenshot of the screen a step failed on, as `.replay/screenshots/<name>-step-<n>-<time>.png`, one per run. */
async function failureScreenshot(
  folder: string,
  name: StepName,
  step: number,
  app: DrivenApp,
): Promise<Screenshot> {
  try {
    const screenshots = await replaySubfolderInside(folder, SCREENSHOTS_FOLDER);
    const file = `${name}-step-${step}-${Date.now()}.png`;
    // A link left in its place would have the screenshot written wherever it points.
    await rm(path.join(screenshots, file), { force: true });
    await app.screenshot(path.join(screenshots, file));
    return { kind: "saved", file: `.replay/${SCREENSHOTS_FOLDER}/${file}` };
  } catch (error) {
    return { kind: "none", reason: error instanceof Error ? error.message : String(error) };
  }
}
