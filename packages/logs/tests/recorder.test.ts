import { describe, expect, it } from "vitest";
import { commandChannel } from "../src/steps/command-channel.js";
import { recordSteps } from "../src/steps/recorder.js";
import { fakeScreen, QUICK } from "./helpers/fake-screen.js";
import { app, button, element } from "./helpers/screens.js";

const createTable = button(["Create a table", "You get a code to pass around."], "action-create-a-table");
const deleteTable = button(["Delete table"], "delete");

function recording(screens: Parameters<typeof fakeScreen>[0]) {
  const { screen, actions } = fakeScreen(screens);
  const channel = commandChannel();
  const stop = new AbortController();
  const ended = recordSteps(screen, channel, stop.signal, QUICK);
  return { channel, actions, stop, ended };
}

describe("recording steps", () => {
  it("records each tap by what it tapped, and saves them on done", async () => {
    const { channel, actions, ended } = recording([[app([createTable])]]);
    expect(await channel.send({ kind: "tap", name: "Create a table", confirm: false })).toEqual({
      ok: true,
      text: `Step 1: tapped "Create a table".`,
    });
    expect(await channel.send({ kind: "type", text: "Friday" })).toMatchObject({ ok: true });
    expect(await channel.send({ kind: "done" })).toEqual({ ok: true, text: "Recorded 2 steps." });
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
    const { channel, actions, ended } = recording([[app([join, join])]]);
    expect(await channel.send({ kind: "tap", name: "Start", confirm: false })).toEqual({
      ok: false,
      error: `Nothing on this screen has the label or id "Start"; send screen to see what's there.`,
    });
    expect(await channel.send({ kind: "tap", name: "Join", confirm: false })).toMatchObject({
      error: `2 elements have the label or id "Join"; name one by its id.`,
    });
    await channel.send({ kind: "done" });
    expect(await ended).toEqual({ kind: "done", steps: [] });
    expect(actions).toEqual([]);
  });

  it("refuses a safe text inside a risky control, since the tap lands on the control", async () => {
    const label = element("text", { label: "Continue", id: "continue-label" });
    const holder = element("button", { label: "Delete account" }, [0, 0, 100, 40], [label]);
    const { channel, actions } = recording([[app([holder])]]);
    expect(await channel.send({ kind: "tap", name: "continue-label", confirm: false })).toMatchObject({
      ok: false,
      error: expect.stringContaining(`looks risky ("delete")`),
    });
    expect(actions).toEqual([]);
  });

  it("refuses, and doesn't do, a step too long to save", async () => {
    const { channel, actions, ended } = recording([[app([createTable])]]);
    expect(await channel.send({ kind: "type", text: "x".repeat(501) })).toMatchObject({ ok: false });
    await channel.send({ kind: "done" });
    expect(await ended).toEqual({ kind: "done", steps: [] });
    expect(actions).toEqual([]);
  });

  it("types nothing while the screen keeps changing", async () => {
    let reading = 0;
    const { screen, actions } = fakeScreen([]);
    screen.describeScreen = async () => [app([element("text", { label: String(reading++) })])];
    const channel = commandChannel();
    void recordSteps(screen, channel, new AbortController().signal, QUICK);
    expect(await channel.send({ kind: "type", text: "Friday" })).toEqual({
      ok: false,
      error: "The screen kept changing, so nothing was typed; try again.",
    });
    expect(actions).toEqual([]);
  });

  it("never hands over a command cancelled before it was sent", async () => {
    const channel = commandChannel();
    expect(await channel.send({ kind: "tap", name: "Deck", confirm: false }, AbortSignal.abort())).toEqual({
      ok: false,
      error: "Cancelled.",
    });
    const taken = channel.receive(new AbortController().signal);
    void channel.send({ kind: "done" });
    expect((await taken).command).toEqual({ kind: "done" });
  });

  it("withdraws a command cancelled before the recorder takes it", async () => {
    const channel = commandChannel();
    const cancel = new AbortController();
    const reply = channel.send({ kind: "tap", name: "Deck", confirm: false }, cancel.signal);
    cancel.abort();
    expect(await reply).toEqual({ ok: false, error: "Cancelled." });
    const taken = channel.receive(new AbortController().signal);
    void channel.send({ kind: "done" });
    expect((await taken).command).toEqual({ kind: "done" });
  });

  it("taps a risky element only with confirm, and records that it was meant", async () => {
    const { channel, actions, ended } = recording([[app([deleteTable])]]);
    expect(await channel.send({ kind: "tap", name: "Delete table", confirm: false })).toEqual({
      ok: false,
      error: `"Delete table" looks risky ("delete"), so it wasn't touched. If the bug needs it, send it again with confirm.`,
    });
    expect(actions).toEqual([]);
    await channel.send({ kind: "tap", name: "Delete table", confirm: true });
    await channel.send({ kind: "done" });
    expect(await ended).toMatchObject({ steps: [{ action: "tap", confirmed: true }] });
  });

  it("marks only risky elements as confirmed", async () => {
    const { channel, ended } = recording([[app([createTable])]]);
    await channel.send({ kind: "tap", name: "Create a table", confirm: true });
    await channel.send({ kind: "done" });
    const [step] = (await ended).steps;
    expect(step).toMatchObject({ action: "tap" });
    expect(step).not.toHaveProperty("confirmed");
  });

  it("ends cut short with the steps so far when stopped, and answers later commands", async () => {
    const { channel, stop, ended } = recording([[app([createTable])]]);
    await channel.send({ kind: "tap", name: "Create a table", confirm: false });
    stop.abort(new Error("The app exited."));
    expect(await ended).toMatchObject({
      kind: "cut-short",
      reason: "The app exited.",
      steps: [{ action: "tap" }],
    });
    channel.close("The recording has ended.");
    expect(await channel.send({ kind: "screen" })).toEqual({ ok: false, error: "The recording has ended." });
  });
});
