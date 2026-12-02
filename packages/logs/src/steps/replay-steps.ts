import type { ScreenElement, TypingRefusal } from "@codual/runner";
import type { AppScreen } from "../app-screen.js";
import { errorText } from "../error-text.js";
import { swipeOn, tapOn, wholeScreen } from "./gestures.js";
import { SIGN_IN_PROMPT, shownText, typingRefusal } from "./password.js";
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
  /** Asks the person to sign in on the simulator, resolving once they say they have; none when no one can. */
  waitForSignIn?: SignInWait | undefined;
}

/** Asks the question and resolves once the person answers; rejects once `signal` aborts, such as when the app exits. */
export type SignInWait = (question: string, signal: AbortSignal | undefined) => Promise<void>;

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
    const previous = steps[index - 1];
    options.onStatus?.(`Step ${number}: ${stepText(step, previous)}`);
    const reason = await doStep(screen, step, { number, previous }, options).catch((error: unknown) =>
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
function stepText(step: Step, previous: Step | undefined): string {
  if (step.action === "type") return `type ${shownText(previous, step.text)}`;
  if (step.action === "password") return "wait for you to sign in";
  if (step.action === "tap") return `tap ${targetText(step.target)}`;
  return `swipe ${step.direction}${step.target === undefined ? "" : ` on ${targetText(step.target)}`}`;
}

/** Where a step stands in the replay: its number from 1, and the step before it. */
interface StepPlace {
  number: number;
  previous: Step | undefined;
}

/** Does the step; returns why it can't be done, or undefined once it is. */
async function doStep(
  screen: AppScreen,
  step: Step,
  { number, previous }: StepPlace,
  options: ReplayOptions,
): Promise<string | undefined> {
  const { signal, timing = STEP_TIMING, waitForSignIn } = options;
  if (step.action === "password") {
    if (waitForSignIn === undefined) return NO_ONE_TO_TYPE_PASSWORD;
    await waitForSignIn(`Step ${number}: ${SIGN_IN_PROMPT}`, signal);
    return undefined;
  }
  if (step.action === "tap")
    return actOn(screen, step.target, step, (element) => tapOn(screen, element), options);
  if (step.action === "swipe" && step.target !== undefined) {
    const { direction } = step;
    return actOn(screen, step.target, step, (element) => swipeOn(screen, element, direction), options);
  }
  if (!(await waitForStillScreen(screen, timing, signal)))
    return `the screen was still changing after ${timing.limitMs / 1000} s, so Replay didn't ${step.action}.`;
  const elements = await screen.describeScreen();
  if (step.action === "swipe") {
    await swipeOn(screen, wholeScreen(elements), step.direction);
    return undefined;
  }
  // A recording never saves text a password could be in; a steps file edited by hand, or saved by an older Replay,
  // doesn't get it typed either.
  const refusal = typingRefusal(elements, previous, step.text);
  if (refusal !== undefined) return SAVED_TEXT_REFUSALS[refusal];
  await screen.typeText(step.text);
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

const SAVED_TEXT_REFUSALS: Readonly<Record<TypingRefusal, string>> = {
  "password-field":
    "this step types saved text where a password field is, and Replay never types passwords; record it again with a password step.",
  "field-hop":
    "this step types saved text with a return or tab that could move it on to a password field, and Replay never types passwords; record it again, typing each field's text on its own.",
};
const NO_ONE_TO_TYPE_PASSWORD =
  "this step needs you to sign in, and Replay never types passwords. Replay these steps with replay run in a terminal to sign in yourself, or start the app already signed in.";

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
