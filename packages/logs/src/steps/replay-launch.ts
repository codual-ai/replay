import { rm } from "node:fs/promises";
import path from "node:path";
import type { DrivenApp } from "../app-screen.js";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { errorText } from "../error-text.js";
import { keepOutOfGit } from "../keep-out-of-git.js";
import { type DrivenRun, driveLaunch } from "../record/record-launch.js";
import type { RecordOptions } from "../record/record-options.js";
import type { Tag } from "../tag.js";
import {
  outcomeText,
  type ReplayOptions,
  replaySteps,
  type Screenshot,
  type SignInWait,
  type StepsOutcome,
} from "./replay-steps.js";
import { readSteps, type StepName } from "./step-file.js";

const SCREENSHOTS_FOLDER = "screenshots";

/**
 * Launches the app like `recordLaunch` and replays the named steps on it, capturing the lines holding `tag` until
 * the last step is done or one fails. The run's notes say how the replay went. Without `waitForSignIn`, a password
 * step ends the replay, since Replay never types passwords; while it waits, no screenshot is taken.
 */
export async function replayLaunch(
  folder: string,
  tag: Tag,
  name: StepName,
  options: Omit<RecordOptions, "seconds"> & Pick<ReplayOptions, "waitForSignIn"> = {},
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
        waitForSignIn: options.waitForSignIn && withoutScreenshots(app, options.waitForSignIn),
      });
      app.note(outcomeText(outcome));
      return outcome;
    },
    options,
  );
}

/** Waits for the user to sign in with screenshots paused; a stop meanwhile leaves them paused, so none shows it. */
function withoutScreenshots(app: DrivenApp, waitForSignIn: SignInWait): SignInWait {
  return async (question, signal) => {
    const resume = await app.pauseScreenshots();
    await waitForSignIn(question, signal);
    resume();
  };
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
    await keepOutOfGit(folder);
    const file = `${name}-step-${step}-${Date.now()}.png`;
    // A link left in its place would have the screenshot written wherever it points.
    await rm(path.join(screenshots, file), { force: true });
    await app.screenshot(path.join(screenshots, file));
    return { kind: "saved", file: `.replay/${SCREENSHOTS_FOLDER}/${file}` };
  } catch (error) {
    return { kind: "none", reason: errorText(error) };
  }
}
