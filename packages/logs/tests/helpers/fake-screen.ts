import type { ScreenElement } from "@codual/runner";
import type { AppScreen } from "../../src/app-screen.js";

/** What the fake screen was asked to do, in order. */
export type Action =
  | { kind: "tap"; x: number; y: number }
  | { kind: "swipe"; from: string; to: string }
  | { kind: "type"; text: string };

/**
 * A screen that reads as `screens[n]` on its nth reading (then the last one, again and again) and records what it
 * is asked to do. `afterTap` moves it on to other screens once tapped.
 */
export function fakeScreen(
  screens: readonly (readonly ScreenElement[])[],
  afterTap: readonly (readonly ScreenElement[])[] = [],
) {
  const actions: Action[] = [];
  let readings = 0;
  let current = screens;
  const screen: AppScreen = {
    describeScreen: async () => {
      const shown = current[Math.min(readings, current.length - 1)] ?? [];
      readings++;
      return [...shown];
    },
    tap: async (x, y) => {
      actions.push({ kind: "tap", x, y });
      if (afterTap.length > 0) {
        current = afterTap;
        readings = 0;
      }
    },
    swipe: async (from, to) => {
      actions.push({ kind: "swipe", from: `${from.x},${from.y}`, to: `${to.x},${to.y}` });
    },
    typeText: async (text) => {
      actions.push({ kind: "type", text });
    },
  };
  return { screen, actions };
}

/** Short waits, so a test of a time limit takes a moment. */
export const QUICK = { intervalMs: 5, limitMs: 150 };

/** The fake screen as recording drives it, with screenshots it never takes. */
export const recordedApp = (screen: AppScreen) => ({ screen, pauseScreenshots: async () => () => undefined });
