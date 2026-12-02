import { describe, expect, it } from "vitest";
import { recordSteps } from "../src/steps/recorder.js";
import { recorderQueue } from "../src/steps/recorder-queue.js";
import { fakeScreen, QUICK, recordedApp } from "./helpers/fake-screen.js";
import { app, button, element } from "./helpers/screens.js";

const createTable = button(["Create a table", "You get a code to pass around."], "action-create-a-table");
const deleteTable = button(["Delete table"], "delete");

function recording(screens: Parameters<typeof fakeScreen>[0]) {
  const { screen, actions } = fakeScreen(screens);
  const queue = recorderQueue();
  const stop = new AbortController();
  const ended = recordSteps(recordedApp(screen), queue, stop.signal, QUICK);
  return { queue, actions, stop, ended };
}

describe("recording steps", () => {
  it("records each tap by what it tapped, and saves them on done", async () => {
    const { queue, actions, ended } = recording([[app([createTable])]]);
    expect(await queue.send({ kind: "tap", name: "Create a table", confirm: false })).toEqual({
      ok: true,
      text: `Step 1: tapped "Create a table".`,
    });
    expect(await queue.send({ kind: "type", text: "Friday" })).toMatchObject({ ok: true });
    expect(await queue.send({ kind: "done" })).toEqual({ ok: true, text: "Recorded 2 steps." });
    expect(await ended).toEqual({
      kind: "done",
      steps: [
        { action: "tap", target: { role: "button", label: "Create a table", id: "action-create-a-table" } },
        { action: "type", text: "Friday" },
      ],
    });
    expect(actions.map((action) => action.kind)).toEqual(["tap", "type"]);
  });

  it("records nothing for a name that isn't there or matches several, and goes on", async () => {
    const join = button(["Join"]);
    const { queue, actions, ended } = recording([[app([join, join])]]);
    expect(await queue.send({ kind: "tap", name: "Start", confirm: false })).toEqual({
      ok: false,
      error: `Nothing on this screen has the label or id "Start"; send screen to see what's there.`,
    });
    expect(await queue.send({ kind: "tap", name: "Join", confirm: false })).toMatchObject({
      error: `2 elements have the label or id "Join"; name one by its id.`,
    });
    await queue.send({ kind: "done" });
    expect(await ended).toEqual({ kind: "done", steps: [] });
    expect(actions).toEqual([]);
  });

  it("refuses a safe text inside a risky control, since the tap lands on the control", async () => {
    const label = element("text", { label: "Continue", id: "continue-label" });
    const holder = element("button", { label: "Delete account" }, [0, 0, 100, 40], [label]);
    const { queue, actions } = recording([[app([holder])]]);
    expect(await queue.send({ kind: "tap", name: "continue-label", confirm: false })).toMatchObject({
      ok: false,
      error: expect.stringContaining(`looks risky ("delete")`),
    });
    expect(actions).toEqual([]);
  });

  it("refuses, and doesn't do, a step too long to save", async () => {
    const { queue, actions, ended } = recording([[app([createTable])]]);
    expect(await queue.send({ kind: "type", text: "x".repeat(501) })).toMatchObject({ ok: false });
    await queue.send({ kind: "done" });
    expect(await ended).toEqual({ kind: "done", steps: [] });
    expect(actions).toEqual([]);
  });

  it("types nothing while the screen keeps changing", async () => {
    let reading = 0;
    const { screen, actions } = fakeScreen([]);
    screen.describeScreen = async () => [app([element("text", { label: String(reading++) })])];
    const queue = recorderQueue();
    void recordSteps(recordedApp(screen), queue, new AbortController().signal, QUICK);
    expect(await queue.send({ kind: "type", text: "Friday" })).toEqual({
      ok: false,
      error: "The screen kept changing, so nothing was typed; try again.",
    });
    expect(actions).toEqual([]);
  });

  it("never hands over a command cancelled before it was sent", async () => {
    const queue = recorderQueue();
    expect(await queue.send({ kind: "tap", name: "Deck", confirm: false }, AbortSignal.abort())).toEqual({
      ok: false,
      error: "Cancelled.",
    });
    const taken = queue.next(new AbortController().signal);
    void queue.send({ kind: "done" });
    expect((await taken).command).toEqual({ kind: "done" });
  });

  it("withdraws a command cancelled before the recorder takes it", async () => {
    const queue = recorderQueue();
    const cancel = new AbortController();
    const reply = queue.send({ kind: "tap", name: "Deck", confirm: false }, cancel.signal);
    cancel.abort();
    expect(await reply).toEqual({ ok: false, error: "Cancelled." });
    const taken = queue.next(new AbortController().signal);
    void queue.send({ kind: "done" });
    expect((await taken).command).toEqual({ kind: "done" });
  });

  it("taps a risky element only with confirm, and records that it was meant", async () => {
    const { queue, actions, ended } = recording([[app([deleteTable])]]);
    expect(await queue.send({ kind: "tap", name: "Delete table", confirm: false })).toEqual({
      ok: false,
      error: `"Delete table" looks risky ("delete"), so it wasn't touched. If the bug needs it, send it again with confirm.`,
    });
    expect(actions).toEqual([]);
    await queue.send({ kind: "tap", name: "Delete table", confirm: true });
    await queue.send({ kind: "done" });
    expect(await ended).toMatchObject({ steps: [{ action: "tap", confirmed: true }] });
  });

  it("marks only risky elements as confirmed", async () => {
    const { queue, ended } = recording([[app([createTable])]]);
    await queue.send({ kind: "tap", name: "Create a table", confirm: true });
    await queue.send({ kind: "done" });
    const [step] = (await ended).steps;
    expect(step).toMatchObject({ action: "tap" });
    expect(step).not.toHaveProperty("confirmed");
  });

  it("ends cut short with the steps so far when stopped, and answers later commands", async () => {
    const { queue, stop, ended } = recording([[app([createTable])]]);
    await queue.send({ kind: "tap", name: "Create a table", confirm: false });
    stop.abort(new Error("The app exited."));
    expect(await ended).toMatchObject({
      kind: "cut-short",
      reason: "The app exited.",
      steps: [{ action: "tap" }],
    });
    queue.close("The recording has ended.");
    expect(await queue.send({ kind: "screen" })).toEqual({ ok: false, error: "The recording has ended." });
  });
});
