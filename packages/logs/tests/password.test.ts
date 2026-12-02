import { describe, expect, it } from "vitest";
import { recordSteps } from "../src/steps/recorder.js";
import { recorderQueue } from "../src/steps/recorder-queue.js";
import { replaySteps } from "../src/steps/replay-steps.js";
import type { Step } from "../src/steps/step-file.js";
import { fakeScreen, QUICK } from "./helpers/fake-screen.js";
import { app, button, element } from "./helpers/screens.js";

const email = element("textField", { label: "Email", id: "email" }, [20, 100, 300, 40]);
const secure = element("secureTextField", { label: "Secret", id: "secret" }, [20, 160, 300, 40]);
const signIn = button(["Sign in"], "sign-in", [20, 220, 300, 44]);
const password = "hunter2-value";

/** A recording of the screen, noting when screenshots pause and resume. */
function recording(screen: Parameters<typeof fakeScreen>[0][number]) {
  const { screen: fake, actions } = fakeScreen([screen]);
  const screenshots: string[] = [];
  const pauseScreenshots = async () => {
    screenshots.push("paused");
    return () => screenshots.push("resumed");
  };
  const queue = recorderQueue();
  const ended = recordSteps({ screen: fake, pauseScreenshots }, queue, new AbortController().signal, QUICK);
  return { queue, actions, ended, screenshots };
}

const typedTexts = (actions: ReturnType<typeof fakeScreen>["actions"]) =>
  actions.flatMap((action) => (action.kind === "type" ? [action.text] : []));

describe("recording a sign-in", () => {
  it("never types into a password field, and records only that the person signed in there", async () => {
    const { queue, actions, ended, screenshots } = recording([app([email, secure, signIn])]);
    await queue.send({ kind: "tap", name: "secret", confirm: false });
    expect(await queue.send({ kind: "type", text: password })).toMatchObject({
      ok: false,
      error: expect.stringContaining("password field"),
    });
    expect(await queue.send({ kind: "sign-in" })).toMatchObject({ ok: true });
    expect(screenshots).toEqual(["paused"]);
    expect(await queue.send({ kind: "password" })).toMatchObject({ ok: true });
    expect(screenshots).toEqual(["paused", "resumed"]);
    await queue.send({ kind: "done" });
    const result = await ended;
    expect(result.steps).toEqual([
      { action: "tap", target: { role: "secureTextField", label: "Secret", id: "secret" } },
      { action: "password" },
    ]);
    expect(JSON.stringify(result)).not.toContain(password);
    expect(typedTexts(actions)).toEqual([]);
  });

  it("does nothing else while the person signs in, and keeps screenshots paused if it ends meanwhile", async () => {
    const { queue, actions, ended, screenshots } = recording([app([email, secure, signIn])]);
    expect(await queue.send({ kind: "password" })).toEqual({ ok: false, error: "Start signing in first." });
    await queue.send({ kind: "sign-in" });
    for (const command of [{ kind: "tap", name: "Sign in", confirm: false }, { kind: "screen" }] as const)
      expect(await queue.send(command)).toEqual({
        ok: false,
        error: "Finish signing in on the simulator first.",
      });
    await queue.send({ kind: "done" });
    expect((await ended).steps).toEqual([]);
    expect(screenshots).toEqual(["paused"]);
    expect(actions).toEqual([]);
  });

  it("refuses text for whatever has focus when no plain field was just tapped", async () => {
    const { queue, actions } = recording([app([email, secure, signIn])]);
    expect(await queue.send({ kind: "type", text: password })).toMatchObject({ ok: false });
    expect(typedTexts(actions)).toEqual([]);
  });

  it("refuses text that could hop on to the next field with return or tab", async () => {
    const { queue } = recording([app([email, secure])]);
    await queue.send({ kind: "tap", name: "Email", confirm: false });
    expect(await queue.send({ kind: "type", text: `tester@example.com\n${password}` })).toMatchObject({
      ok: false,
    });
  });

  it("refuses text after a return or tab even with no password field in sight, saying why", async () => {
    const { queue, actions } = recording([app([email, signIn])]);
    await queue.send({ kind: "tap", name: "Email", confirm: false });
    for (const text of [`tester@example.com\n${password}`, `tester@example.com\t${password}`])
      expect(await queue.send({ kind: "type", text })).toEqual({
        ok: false,
        error: expect.stringContaining("return or tab"),
      });
    expect(await queue.send({ kind: "type", text: "tester@example.com\n" })).toMatchObject({ ok: true });
    expect(typedTexts(actions)).toEqual(["tester@example.com\n"]);
  });

  it("saves the text typed into a plain field just tapped", async () => {
    const { queue, ended } = recording([app([email, secure])]);
    await queue.send({ kind: "tap", name: "Email", confirm: false });
    expect(await queue.send({ kind: "type", text: "tester@example.com" })).toMatchObject({ ok: true });
    await queue.send({ kind: "done" });
    expect(await ended).toMatchObject({
      steps: [{ action: "tap" }, { action: "type", text: "tester@example.com" }],
    });
  });
});

describe("replaying a password step", () => {
  const tapSecret: Step = {
    action: "tap",
    target: { role: "secureTextField", label: "Secret", id: "secret" },
  };
  const steps: Step[] = [
    tapSecret,
    { action: "password" },
    { action: "tap", target: { role: "textField", label: "Email", id: "email" } },
  ];
  const noScreenshot = async () => ({ kind: "none" as const, reason: "" });

  it("waits for the person to sign in on the simulator, then carries on, typing nothing itself", async () => {
    const { screen, actions } = fakeScreen([[app([email, secure])]]);
    const questions: string[] = [];
    const outcome = await replaySteps(screen, steps, {
      screenshot: noScreenshot,
      timing: QUICK,
      waitForSignIn: async (question) => {
        questions.push(question);
        expect(actions).toHaveLength(1);
      },
    });
    expect(outcome).toEqual({ kind: "finished", stepCount: 3 });
    expect(questions).toEqual([
      "Step 2: Sign in on the simulator. When you're fully signed in, press Enter.",
    ]);
    expect(actions.map((action) => action.kind)).toEqual(["tap", "tap"]);
  });

  it("stops waiting when the run stops, such as when the app exits", async () => {
    const { screen } = fakeScreen([[app([email, secure])]]);
    const stop = new AbortController();
    const outcome = await replaySteps(screen, steps, {
      screenshot: noScreenshot,
      timing: QUICK,
      signal: stop.signal,
      waitForSignIn: (_question, signal) => {
        const waiting = new Promise<void>((_resolve, reject) =>
          signal?.addEventListener("abort", () => reject(signal.reason)),
        );
        stop.abort(new Error("The app exited."));
        return waiting;
      },
    });
    expect(outcome).toMatchObject({ kind: "failed", step: 2, reason: "The app exited." });
  });

  it("stops at the step when no one can sign in, doing nothing after", async () => {
    const { screen, actions } = fakeScreen([[app([email, secure])]]);
    const outcome = await replaySteps(screen, steps, { screenshot: noScreenshot, timing: QUICK });
    expect(outcome).toMatchObject({
      kind: "failed",
      step: 2,
      reason: expect.stringContaining("Replay never types passwords"),
    });
    expect(actions.map((action) => action.kind)).toEqual(["tap"]);
  });

  it("never shows or types older saved text that went into a password field", async () => {
    const { screen, actions } = fakeScreen([[app([email, secure])]]);
    const older: Step[] = [tapSecret, { action: "type", text: password }];
    const statuses: string[] = [];
    const outcome = await replaySteps(screen, older, {
      screenshot: noScreenshot,
      timing: QUICK,
      onStatus: (text) => statuses.push(text),
    });
    expect(outcome).toMatchObject({
      kind: "failed",
      step: 2,
      reason: expect.stringContaining("password field"),
    });
    expect(statuses).toContain("Step 2: type text that may be a password");
    expect(JSON.stringify({ outcome, statuses })).not.toContain(password);
    expect(typedTexts(actions)).toEqual([]);
  });

  it("never types saved text after a tap on a password field, even once that field has gone", async () => {
    const { screen, actions } = fakeScreen([[app([email, secure])]], [[app([email, signIn])]]);
    const older: Step[] = [tapSecret, { action: "type", text: password }];
    const outcome = await replaySteps(screen, older, { screenshot: noScreenshot, timing: QUICK });
    expect(outcome).toMatchObject({
      kind: "failed",
      step: 2,
      reason: expect.stringContaining("password field"),
    });
    expect(typedTexts(actions)).toEqual([]);
  });

  it("stops at older saved text after a return or tab, typing none of it, whatever the screen", async () => {
    const { screen, actions } = fakeScreen([[app([email, signIn])]]);
    const tapEmail: Step = { action: "tap", target: { role: "textField", label: "Email", id: "email" } };
    const older: Step[] = [tapEmail, { action: "type", text: `tester@example.com\n${password}` }, tapEmail];
    const statuses: string[] = [];
    const outcome = await replaySteps(screen, older, {
      screenshot: noScreenshot,
      timing: QUICK,
      onStatus: (text) => statuses.push(text),
    });
    expect(outcome).toEqual({
      kind: "failed",
      step: 2,
      reason: expect.stringContaining("return or tab"),
      screenshot: { kind: "none", reason: "" },
    });
    expect(JSON.stringify({ outcome, statuses })).not.toContain(password);
    expect(actions.map((action) => action.kind)).toEqual(["tap"]);
  });

  it("still types saved text that ends with a return when no password field is on screen", async () => {
    const { screen, actions } = fakeScreen([[app([email, signIn])]]);
    const steps: Step[] = [{ action: "type", text: "milk\n" }];
    expect(await replaySteps(screen, steps, { screenshot: noScreenshot, timing: QUICK })).toEqual({
      kind: "finished",
      stepCount: 1,
    });
    expect(typedTexts(actions)).toEqual(["milk\n"]);
  });
});
