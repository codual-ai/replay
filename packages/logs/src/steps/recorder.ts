import { formatScreen, type ScreenElement } from "@codual/runner";
import type { AppScreen, DrivenApp } from "../app-screen.js";
import { errorText } from "../error-text.js";
import { swipeOn, tapOn, wholeScreen } from "./gestures.js";
import { TYPING_REFUSALS, typingRefusal } from "./password.js";
import type { RecordCommand } from "./record-command.js";
import type { RecorderQueue } from "./recorder-queue.js";
import { riskyPhrase } from "./risky.js";
import { MAX_RECORDED_STEPS, type Step, stepCount, type Target, unsavableReason } from "./step-file.js";
import { holdersOf, resolveName, screenTitle, targetOf, targetText } from "./target.js";
import { type WaitTiming, waitFor, waitForStillScreen } from "./wait-for.js";

/** How a recording ended: on `done`, or cut short (the app exited, or the user stopped), with the steps so far. */
export type RecordingEnd =
  | { kind: "done"; steps: Step[] }
  | { kind: "cut-short"; steps: Step[]; reason: string };

/** How long recording waits for a named element: shorter than a replay, since the person can see the screen. */
const RECORD_TIMING: WaitTiming = { intervalMs: 250, limitMs: 5_000 };

/**
 * Does each command from the queue on the app's screen and records the taps, typing and swipes that worked,
 * by what they acted on, until `done` or `signal` aborts. A command that fails is answered and not recorded. While
 * the person signs in, from `sign-in` to `password`, nothing else is done and no screenshot is taken; a recording
 * that ends meanwhile takes no more.
 */
export async function recordSteps(
  { screen, pauseScreenshots }: Pick<DrivenApp, "screen" | "pauseScreenshots">,
  queue: RecorderQueue,
  signal: AbortSignal,
  timing: WaitTiming = RECORD_TIMING,
): Promise<RecordingEnd> {
  const steps: Step[] = [];
  let resumeScreenshots: (() => void) | undefined;
  for (;;) {
    const queued = await queue.next(signal).catch(() => undefined);
    if (queued === undefined) return { kind: "cut-short", steps, reason: errorText(signal.reason) };
    const { command } = queued;
    if (command.kind === "done") {
      queued.answer({ ok: true, text: `Recorded ${stepCount(steps.length)}.` });
      return { kind: "done", steps };
    }
    try {
      const isSigningIn = resumeScreenshots !== undefined;
      if (isSigningIn !== (command.kind === "password")) throw new Error(signInOrder(isSigningIn));
      if (command.kind === "sign-in") {
        resumeScreenshots = await pauseScreenshots();
        queued.answer({ ok: true, text: SIGNING_IN });
        continue;
      }
      const done = await perform(screen, command, {
        timing,
        signal,
        stepCount: steps.length,
        previous: steps.at(-1),
      });
      if (done.step !== undefined) steps.push(done.step);
      if (command.kind === "password") {
        resumeScreenshots?.();
        resumeScreenshots = undefined;
      }
      queued.answer({ ok: true, text: done.text });
    } catch (error) {
      queued.answer({ ok: false, error: errorText(error) });
      if (signal.aborted) return { kind: "cut-short", steps, reason: errorText(signal.reason) };
    }
  }
}

const SIGNING_IN =
  "Ask the person to sign in on the simulator themselves: the password, submit, and any code it asks for. Send password once they're past sign-in; until then nothing else is done and no screenshot is taken.";

/** Why a command can't come now: only `password` ends signing in, and it comes only after `sign-in`. */
const signInOrder = (isSigningIn: boolean) =>
  isSigningIn ? "Finish signing in on the simulator first." : "Start signing in first.";

interface Context {
  timing: WaitTiming;
  signal: AbortSignal;
  stepCount: number;
  previous: Step | undefined;
}

type Performed = { text: string; step: Step | undefined };

/** A step about to be done: what it saves, the gesture that does it, and the reply once done. */
interface Planned {
  step: Step;
  act: () => Promise<void>;
  text: string;
}

async function perform(
  screen: AppScreen,
  command: Exclude<RecordCommand, { kind: "done" | "sign-in" }>,
  context: Context,
): Promise<Performed> {
  if (command.kind === "screen") {
    await waitForStillScreen(screen, context.timing, context.signal);
    return { text: formatScreen(await screen.describeScreen()), step: undefined };
  }
  if (context.stepCount >= MAX_RECORDED_STEPS)
    throw new Error(`A recording holds at most ${MAX_RECORDED_STEPS} steps; send done to save them.`);
  const planned = await plan(screen, command, context);
  // Checked before acting, so a step that couldn't be saved is never done either.
  const unsavable = unsavableReason(planned.step);
  if (unsavable !== undefined) throw new Error(`This step can't be saved: ${unsavable}`);
  await planned.act();
  return { text: `Step ${context.stepCount + 1}: ${planned.text}.`, step: planned.step };
}

function plan(
  screen: AppScreen,
  command: Exclude<RecordCommand, { kind: "done" | "sign-in" | "screen" }>,
  context: Context,
): Promise<Planned> {
  if (command.kind === "type") return planTyping(screen, command.text, context);
  if (command.kind === "password") return Promise.resolve(PASSWORD_STEP);
  if (command.kind === "tap") return planTap(screen, command, context);
  return planSwipe(screen, command, context);
}

async function planTyping(screen: AppScreen, text: string, context: Context): Promise<Planned> {
  await waitForStill(screen, context, "nothing was typed");
  const refusal = typingRefusal(await screen.describeScreen(), context.previous, text);
  if (refusal !== undefined) throw new Error(TYPING_REFUSALS[refusal]);
  return {
    step: { action: "type", text },
    act: () => screen.typeText(text),
    text: `typed ${JSON.stringify(text)}`,
  };
}

/** The person signed in on the simulator themselves; the step only marks where, for replays to wait. */
const PASSWORD_STEP: Planned = {
  step: { action: "password" },
  act: async () => undefined,
  text: "recorded a password step; each replay pauses here for you to sign in",
};

async function planTap(
  screen: AppScreen,
  named: Extract<RecordCommand, { kind: "tap" }>,
  context: Context,
): Promise<Planned> {
  const { element, target, confirmed } = await pointAt(screen, named, context);
  return {
    step: { action: "tap", target, ...confirmed },
    act: () => tapOn(screen, element),
    text: `tapped ${targetText(target)}`,
  };
}

async function planSwipe(
  screen: AppScreen,
  { direction, name, confirm }: Extract<RecordCommand, { kind: "swipe" }>,
  context: Context,
): Promise<Planned> {
  if (name === undefined) {
    await waitForStill(screen, context, "it wasn't swiped");
    const whole = wholeScreen(await screen.describeScreen());
    return {
      step: { action: "swipe", direction },
      act: () => swipeOn(screen, whole, direction),
      text: `swiped ${direction}`,
    };
  }
  const { element, target, confirmed } = await pointAt(screen, { name, confirm }, context);
  return {
    step: { action: "swipe", direction, target, ...confirmed },
    act: () => swipeOn(screen, element, direction),
    text: `swiped ${direction} on ${targetText(target)}`,
  };
}

/** Waits for a still screen; fails, saying what wasn't done, when it never stands still. */
async function waitForStill(screen: AppScreen, { timing, signal }: Context, notDone: string): Promise<void> {
  if (!(await waitForStillScreen(screen, timing, signal)))
    throw new Error(`The screen kept changing, so ${notDone}; try again.`);
}

interface Pointed {
  element: ScreenElement;
  target: Target;
  confirmed: { confirmed?: true };
}

/**
 * The element a person named, the target that finds it again, and whether it was confirmed; fails when the element
 * (or the control holding it) is risky and `confirm` isn't set.
 */
async function pointAt(
  screen: AppScreen,
  { name, confirm }: { name: string; confirm: boolean },
  { timing, signal }: Context,
): Promise<Pointed> {
  const { wait, elements } = await waitFor(screen, (read) => resolveName(read, name), timing, signal);
  const quoted = JSON.stringify(name);
  if (wait.kind === "missing" || wait.kind === "other-screen")
    throw new Error(`Nothing on this screen has the label or id ${quoted}; send screen to see what's there.`);
  if (wait.kind === "ambiguous")
    throw new Error(`${wait.count} elements have the label or id ${quoted}; name one by its id.`);
  if (wait.kind === "unsettled")
    throw new Error(`The screen kept changing, so ${quoted} wasn't touched; try again.`);
  const target = targetOf(wait.element, screenTitle(elements));
  const phrase = riskyPhrase(wait.element, holdersOf(elements, wait.element));
  return { element: wait.element, target, confirmed: confirmation(target, phrase, confirm) };
}

/** `confirmed` for a risky element tapped with confirm; fails for one without. Only risky elements are marked. */
function confirmation(target: Target, phrase: string | undefined, confirm: boolean): { confirmed?: true } {
  if (phrase === undefined) return {};
  if (confirm) return { confirmed: true };
  throw new Error(
    `${targetText(target)} looks risky ("${phrase}"), so it wasn't touched. If the bug needs it, send it again with confirm.`,
  );
}
