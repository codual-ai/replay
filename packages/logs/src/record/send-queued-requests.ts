import { redacted } from "../crash/redacted.js";
import { pathlessErrorText } from "../error-text.js";
import type { NetworkActivity } from "../network/network-capture.js";
import { isNetworkQuiet } from "../network/network-quiet.js";
import { anySignal } from "./abort-signals.js";

// The app hears it went to the background about 1 s after the command returns, so quiet before then means nothing.
const MIN_WAIT_MS = 3_000;
const QUIET_MS = 2_000;
const MAX_WAIT_MS = 10_000;
const POLL_MS = 250;
// The command takes about 1 s; its own tool allows minutes, far too long to hold up the end of a run.
const BACKGROUND_LIMIT_MS = 10_000;

/** The app at the end of a run, as letting it send its queued requests needs it. */
export interface EndingApp {
  sendToBackground(signal?: AbortSignal): Promise<void>;
  readActivity(): Promise<NetworkActivity>;
}

/** How the wait ended, and how long it took from asking to send the app to the background, command included. */
type Waited =
  | { kind: "quiet"; waitedMs: number }
  | { kind: "busy"; waitedMs: number; inFlight: number }
  | { kind: "stopped" };

const STOPPED_NOTE = "Stopped waiting for the app's requests to finish: the run was stopped.";

/**
 * Lets the app send requests it has queued, as analytics libraries do when the app leaves the screen: sends it to the
 * background, then waits until its requests have been quiet for a while, within a time limit. Says what happened in
 * a note, and never fails; it does nothing when its requests aren't being watched, as there'd be nothing to wait on.
 */
export async function sendQueuedRequests(
  app: EndingApp,
  note: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  try {
    if ((await app.readActivity()).kind === "unseen") return;
    const startedAt = Date.now();
    await sendWithinLimit(app, signal);
    note(waitedNote(await waitForQuiet(app, startedAt, signal)));
  } catch (error) {
    note(
      signal?.aborted
        ? STOPPED_NOTE
        : `Couldn't let the app send its queued requests: ${redacted(pathlessErrorText(error))}`,
    );
  }
}

/** Sends the app to the background, stopping the command once BACKGROUND_LIMIT_MS pass. */
async function sendWithinLimit(app: EndingApp, signal?: AbortSignal): Promise<void> {
  const limit = new AbortController();
  const timer = setTimeout(
    () =>
      limit.abort(new Error(`Sending the app to the background took over ${BACKGROUND_LIMIT_MS / 1000} s.`)),
    BACKGROUND_LIMIT_MS,
  );
  try {
    await app.sendToBackground(anySignal(signal, limit.signal));
  } finally {
    clearTimeout(timer);
  }
}

/** Waits until the requests are quiet, from MIN_WAIT_MS to MAX_WAIT_MS after the app went to the background. */
async function waitForQuiet(app: EndingApp, startedAt: number, signal?: AbortSignal): Promise<Waited> {
  const sentAt = Date.now();
  for (;;) {
    await pause(POLL_MS, signal);
    if (signal?.aborted) return { kind: "stopped" };
    const activity = await app.readActivity();
    const now = Date.now();
    const waitedMs = now - startedAt;
    if (now - sentAt >= MIN_WAIT_MS && isNetworkQuiet(activity, now, QUIET_MS))
      return { kind: "quiet", waitedMs };
    if (now - sentAt >= MAX_WAIT_MS) {
      const inFlight = activity.kind === "watched" ? activity.inFlight : 0;
      return { kind: "busy", waitedMs, inFlight };
    }
  }
}

function waitedNote(waited: Waited): string {
  if (waited.kind === "stopped") return STOPPED_NOTE;
  const seconds = `${(waited.waitedMs / 1000).toFixed(1)} s`;
  if (waited.kind === "quiet")
    return `Sent the app to the background and waited ${seconds} for its requests to finish.`;
  if (waited.inFlight === 0) return `Stopped waiting after ${seconds}: the app was still making requests.`;
  const requests = waited.inFlight === 1 ? "1 request" : `${waited.inFlight} requests`;
  return `Stopped waiting after ${seconds} with ${requests} still in progress.`;
}

/** Resolves after `ms`, or at once when `signal` aborts. Not `node:timers/promises`, which fake timers don't reach. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
