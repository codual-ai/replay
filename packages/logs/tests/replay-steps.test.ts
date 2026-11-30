import { describe, expect, it, vi } from "vitest";
import { outcomeText, replaySteps } from "../src/steps/replay-steps.js";
import type { Step } from "../src/steps/step-file.js";
import { fakeScreen, QUICK } from "./helpers/fake-screen.js";
import { app, button, element } from "./helpers/screens.js";

const startPlaying = button(["Start playing"], "sheet-primary", [22, 664, 349, 54]);
const tapStart: Step = {
  action: "tap",
  target: { role: "button", label: "Start playing", id: "sheet-primary" },
};
const screenshot = vi.fn(async (step: number) => ({
  kind: "saved" as const,
  file: `.replay/screenshots/deck-step-${step}.png`,
}));
const options = { screenshot, timing: QUICK };

describe("replaying steps", () => {
  it("taps each element where it is now, once the screen is still", async () => {
    const moved = button(["Start playing"], "sheet-primary", [22, 100, 349, 54]);
    const { screen, actions } = fakeScreen([[app([moved])]]);
    const typing: Step = { action: "type", text: "Table one" };
    const outcome = await replaySteps(screen, [tapStart, typing], options);
    expect(outcome).toEqual({ kind: "finished", stepCount: 2 });
    expect(actions).toEqual([
      { kind: "tap", x: 196.5, y: 127 },
      { kind: "type", text: "Table one" },
    ]);
  });

  it("waits for an element that shows up later", async () => {
    const { screen, actions } = fakeScreen([[app([])], [app([])], [app([startPlaying])]]);
    expect(await replaySteps(screen, [tapStart], options)).toEqual({ kind: "finished", stepCount: 1 });
    expect(actions).toHaveLength(1);
  });

  it("stops at a missing element with its step, the message and a screenshot, tapping nothing else", async () => {
    const lookAlike = button(["Start playing now"], "sheet-primary");
    const { screen, actions } = fakeScreen([[app([lookAlike])]]);
    const first: Step = { action: "tap", target: { role: "button", label: "Start playing now" } };
    const outcome = await replaySteps(screen, [first, first, tapStart, first], options);
    expect(outcome).toMatchObject({ kind: "failed", step: 3 });
    expect(outcomeText(outcome)).toBe(
      `Step 3: couldn't find "Start playing" on this screen.\nScreenshot: .replay/screenshots/deck-step-3.png`,
    );
    expect(screenshot).toHaveBeenLastCalledWith(3);
    expect(actions).toHaveLength(2);
  });

  it("taps none of several matching elements", async () => {
    const { screen, actions } = fakeScreen([[app([startPlaying, startPlaying])]]);
    const outcome = await replaySteps(screen, [tapStart], options);
    expect(outcome).toMatchObject({
      reason: `2 elements match "Start playing" on this screen, so Replay touched none of them.`,
    });
    expect(actions).toEqual([]);
  });

  it("gives up on a screen that never stands still", async () => {
    let frame = 0;
    const { screen, actions } = fakeScreen([]);
    screen.describeScreen = async () => [app([startPlaying, element("text", { label: `${frame++}` })])];
    const outcome = await replaySteps(screen, [tapStart], options);
    expect(outcome).toMatchObject({
      reason: `the screen was still changing after 0.15 s, so Replay didn't touch "Start playing".`,
    });
    expect(actions).toEqual([]);
  });

  it("types nothing while the screen keeps changing", async () => {
    let reading = 0;
    const { screen, actions } = fakeScreen([]);
    screen.describeScreen = async () => [app([element("text", { label: String(reading++) })])];
    const outcome = await replaySteps(screen, [{ action: "type", text: "Friday" }], options);
    expect(outcome).toMatchObject({
      kind: "failed",
      reason: "the screen was still changing after 0.15 s, so Replay didn't type.",
    });
    expect(actions).toEqual([]);
  });

  it("counts the time limit from the first reading, which waits for the helper to start", async () => {
    const { screen, actions } = fakeScreen([[app([startPlaying])]]);
    const describe = screen.describeScreen;
    let isFirst = true;
    screen.describeScreen = async () => {
      if (isFirst) await new Promise((resolve) => setTimeout(resolve, QUICK.limitMs * 2));
      isFirst = false;
      return describe();
    };
    expect(await replaySteps(screen, [tapStart], options)).toEqual({ kind: "finished", stepCount: 1 });
    expect(actions).toHaveLength(1);
  });

  it("refuses a risky element unless the step was recorded with --confirm, checking the element it found", async () => {
    // The recorded name still matches, but the control now holds a risky text.
    const changed = element(
      "button",
      { label: "Continue", id: "primary" },
      [0, 0, 100, 40],
      [element("text", { label: "Continue" }), element("text", { label: "Delete account" })],
    );
    const step: Step = { action: "tap", target: { role: "button", label: "Continue", id: "primary" } };
    const refused = fakeScreen([[app([changed])]]);
    expect(await replaySteps(refused.screen, [step], options)).toMatchObject({
      step: 1,
      reason: `"Continue" looks risky ("delete") and the step wasn't recorded with --confirm, so Replay didn't touch it.`,
    });
    expect(refused.actions).toEqual([]);
    const confirmed = fakeScreen([[app([changed])]]);
    await replaySteps(confirmed.screen, [{ ...step, confirmed: true }], options);
    expect(confirmed.actions).toHaveLength(1);
  });

  it("refuses a safe text inside a risky control, since the tap lands on the control", async () => {
    const label = element("text", { label: "Continue", id: "continue-label" });
    const holder = element("button", { label: "Delete account" }, [0, 0, 100, 40], [label]);
    const { screen, actions } = fakeScreen([[app([holder])]]);
    const step: Step = { action: "tap", target: { role: "text", label: "Continue", id: "continue-label" } };
    expect(await replaySteps(screen, [step], options)).toMatchObject({ kind: "failed", step: 1 });
    expect(actions).toEqual([]);
  });

  it("still finishes when the app exits right after the last step", async () => {
    const { screen } = fakeScreen([[app([startPlaying])]]);
    const stop = new AbortController();
    const tap = screen.tap;
    screen.tap = async (x, y) => {
      await tap(x, y);
      stop.abort(new Error("The app exited."));
    };
    const outcome = await replaySteps(screen, [tapStart], { ...options, signal: stop.signal });
    expect(outcome).toEqual({ kind: "finished", stepCount: 1 });
  });

  it("says the app exited when it exits during a step's wait, with no screenshot", async () => {
    const { screen } = fakeScreen([[app([])]]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("The app exited.")), QUICK.limitMs / 5);
    const outcome = await replaySteps(screen, [tapStart, tapStart, tapStart], {
      ...options,
      signal: stop.signal,
    });
    expect(outcomeText(outcome)).toBe("Step 1: The app exited.\nNo screenshot: the replay had stopped.");
  });

  it("guards a swipe on a risky element too, and swipes the whole screen when it names none", async () => {
    const row = button(["Remove"], "row", [0, 100, 200, 50]);
    const { screen, actions } = fakeScreen([[app([row])]]);
    const onRow: Step = {
      action: "swipe",
      direction: "left",
      target: { role: "button", label: "Remove", id: "row" },
    };
    expect(await replaySteps(screen, [onRow], options)).toMatchObject({ kind: "failed", step: 1 });
    expect(await replaySteps(screen, [{ action: "swipe", direction: "up" }], options)).toMatchObject({
      kind: "finished",
    });
    expect(actions).toEqual([{ kind: "swipe", from: "196.5,596.4", to: "196.5,255.6" }]);
  });

  it("ends a failed step plainly when the helper fails", async () => {
    const { screen } = fakeScreen([[app([startPlaying])]]);
    screen.tap = async () => {
      throw new Error("The UI-test helper stopped.");
    };
    const outcome = await replaySteps(screen, [tapStart], options);
    expect(outcomeText(outcome)).toContain("Step 1: The UI-test helper stopped.");
  });
});
