import { setTimeout as delay } from "node:timers/promises";
import type { ScreenElement } from "@codual/runner";
import type { AppScreen } from "../app-screen.js";
import type { Resolution } from "./target.js";

/** What reading the screen needs. */
type ScreenReader = Pick<AppScreen, "describeScreen">;

export interface WaitTiming {
  intervalMs: number;
  limitMs: number;
}

/** How long a step waits for its element to appear and stop moving. */
export const STEP_TIMING: WaitTiming = { intervalMs: 250, limitMs: 15_000 };
/** How long the last step's screen gets to settle before the run ends. */
export const LAST_SCREEN_TIMING: WaitTiming = { intervalMs: 250, limitMs: 5_000 };

/** The element once it is found on a still screen; else, at the time limit, why not (`unsettled`: found, but the screen never stood still). */
export type Wait = Resolution | { kind: "unsettled" };

/**
 * Reads the screen until it reads the same twice in a row with `locate` finding its element, so a step never acts
 * while something moves over it. Gives up at the time limit, counted from the first reading (the helper's first
 * answer can take a while), with the last reading. Returns the screen it last read too.
 */
export async function waitFor(
  screen: ScreenReader,
  locate: (elements: readonly ScreenElement[]) => Resolution,
  { intervalMs, limitMs }: WaitTiming,
  signal?: AbortSignal,
): Promise<{ wait: Wait; elements: readonly ScreenElement[] }> {
  let elements = await screen.describeScreen();
  let reading = JSON.stringify(elements);
  const giveUpAt = Date.now() + limitMs;
  for (;;) {
    await pause(intervalMs, signal);
    const previous = reading;
    elements = await screen.describeScreen();
    reading = JSON.stringify(elements);
    const current = locate(elements);
    if (current.kind === "found" && reading === previous) return { wait: current, elements };
    if (Date.now() >= giveUpAt)
      return { wait: current.kind === "found" ? { kind: "unsettled" } : current, elements };
  }
}

/** Reads the screen until two readings in a row match, or the time limit passes; says whether it stood still. */
export async function waitForStillScreen(
  screen: ScreenReader,
  { intervalMs, limitMs }: WaitTiming,
  signal?: AbortSignal,
): Promise<boolean> {
  let previous = JSON.stringify(await screen.describeScreen());
  const giveUpAt = Date.now() + limitMs;
  while (Date.now() < giveUpAt) {
    await pause(intervalMs, signal);
    const current = JSON.stringify(await screen.describeScreen());
    if (current === previous) return true;
    previous = current;
  }
  return false;
}

const pause = (ms: number, signal: AbortSignal | undefined) =>
  delay(ms, undefined, signal === undefined ? {} : { signal });
