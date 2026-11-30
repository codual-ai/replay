import type { ScreenElement } from "@codual/runner";
import type { AppScreen } from "../app-screen.js";
import { swipeOn, tapOn, wholeScreen } from "./gestures.js";
import { riskyPhrase } from "./risky.js";
import { type Step, stepCount, type Target } from "./step-file.js";
import { holdersOf, resolveTarget, targetText } from "./target.js";
import {
  LAST_SCREEN_TIMING,
  STEP_TIMING,
  type Wait,
  type WaitTiming,
  waitFor,
  waitForStillScreen,
} from "./wait-for.js";

/** A screenshot taken when a step failed, or why there is none. */
export type Screenshot = { kind: "saved"; file: string } | { kind: "none"; reason: string };

/** How replaying went: every step done, or the first one that couldn't be, which ended the replay. */
export type StepsOutcome =
  | { kind: "finished"; stepCount: number }
  | { kind: "failed"; step: number; reason: string; screenshot: Screenshot };

export interface ReplayOptions {
  /** Takes a screenshot for the step that failed, numbered from 1. */
  screenshot: (step: number) => Promise<Screenshot>;
  signal?: AbortSignal | undefined;
  onStatus?: ((text: string) => void) | undefined;
  timing?: WaitTiming;
}

/**
 * Does each step on the app's screen in turn, once its element is there and still. A step whose element is missing,
 * matched more than once, never still, or risky without a recorded confirmation ends the replay: nothing else is
 * ever touched in its place.
 */
export async function replaySteps(
  screen: AppScreen,
  steps: readonly Step[],
  options: ReplayOptions,
): Promise<StepsOutcome> {
  for (const [index, step] of steps.entries()) {
    const number = index + 1;
    options.onStatus?.(`Step ${number}: ${stepText(step)}`);
    const reason = await doStep(screen, step, options).catch((error: unknown) =>
      // A stop aborts the step's wait; the stop's own reason, such as the app exiting, says why.
      errorText(options.signal?.aborted ? options.signal.reason : error),
    );
    if (reason !== undefined)
      return { kind: "failed", step: number, reason, screenshot: await failureScreenshot(number, options) };
  }
  // Every step is done: the app exiting now, as a crash after the last tap would, still ends a finished replay.
  await waitForStillScreen(screen, LAST_SCREEN_TIMING, options.signal).catch(() => undefined);
  return { kind: "finished", stepCount: steps.length };
}

/** Once the replay is stopped there is no screenshot: the app may be gone, and taking one would be stopped too. */
async function failureScreenshot(step: number, { screenshot, signal }: ReplayOptions): Promise<Screenshot> {
  if (signal?.aborted) return { kind: "none", reason: "the replay had stopped." };
  return screenshot(step);
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The replay's result in a line or two, for the run's notes and the person waiting. */
export function outcomeText(outcome: StepsOutcome): string {
  if (outcome.kind === "finished") return `Replayed all ${stepCount(outcome.stepCount)}.`;
  const shot =
    outcome.screenshot.kind === "saved"
      ? `Screenshot: ${outcome.screenshot.file}`
      : `No screenshot: ${outcome.screenshot.reason}`;
  return `Step ${outcome.step}: ${outcome.reason}\n${shot}`;
}

/** What the step does, as the person waiting reads it. */
function stepText(step: Step): string {
  if (step.action === "type") return `type ${JSON.stringify(step.text)}`;
  if (step.action === "tap") return `tap ${targetText(step.target)}`;
  return `swipe ${step.direction}${step.target === undefined ? "" : ` on ${targetText(step.target)}`}`;
}

/** Does the step; returns why it can't be done, or undefined once it is. */
async function doStep(screen: AppScreen, step: Step, options: ReplayOptions): Promise<string | undefined> {
  const { signal, timing = STEP_TIMING } = options;
  if (step.action === "tap")
    return actOn(screen, step.target, step, (element) => tapOn(screen, element), options);
  if (step.action === "swipe" && step.target !== undefined) {
    const { direction } = step;
    return actOn(screen, step.target, step, (element) => swipeOn(screen, element, direction), options);
  }
  if (!(await waitForStillScreen(screen, timing, signal)))
    return `the screen was still changing after ${timing.limitMs / 1000} s, so Replay didn't ${step.action}.`;
  if (step.action === "type") await screen.typeText(step.text);
  else await swipeOn(screen, wholeScreen(await screen.describeScreen()), step.direction);
  return undefined;
}

/** Waits for the target's element, checks it is safe to touch, then acts on it; returns why not otherwise. */
async function actOn(
  screen: AppScreen,
  target: Target,
  { confirmed }: { confirmed?: true | undefined },
  act: (element: ScreenElement) => Promise<void>,
  { signal, timing = STEP_TIMING }: ReplayOptions,
): Promise<string | undefined> {
  const { wait, elements } = await waitFor(screen, (read) => resolveTarget(read, target), timing, signal);
  if (wait.kind !== "found") return notFoundReason(target, wait, timing);
  const refusal = riskReason(
    target,
    riskyPhrase(wait.element, holdersOf(elements, wait.element)),
    confirmed === true,
  );
  if (refusal !== undefined) return refusal;
  await act(wait.element);
  return undefined;
}

function riskReason(target: Target, phrase: string | undefined, isConfirmed: boolean): string | undefined {
  if (phrase === undefined || isConfirmed) return undefined;
  return `${targetText(target)} looks risky ("${phrase}") and the step wasn't recorded with --confirm, so Replay didn't touch it.`;
}

function notFoundReason(target: Target, wait: Exclude<Wait, { kind: "found" }>, timing: WaitTiming): string {
  const name = targetText(target);
  if (wait.kind === "missing") return `couldn't find ${name} on this screen.`;
  if (wait.kind === "ambiguous")
    return `${wait.count} elements match ${name} on this screen, so Replay touched none of them.`;
  if (wait.kind === "unsettled")
    return `the screen was still changing after ${timing.limitMs / 1000} s, so Replay didn't touch ${name}.`;
  const here = wait.title === undefined ? "this screen has no title" : `this screen is "${wait.title}"`;
  return `couldn't find ${name}: it was on the "${target.screen ?? ""}" screen, and ${here}.`;
}
