import type { Drive } from "../app-screen.js";
import { errorText } from "../error-text.js";
import { type DrivenRun, driveLaunch } from "../record/record-launch.js";
import type { RecordOptions } from "../record/record-options.js";
import type { Run } from "../runs.js";
import type { Tag } from "../tag.js";
import type { RecordCommand, Reply } from "./record-command.js";
import { type RecordingEnd, recordSteps } from "./recorder.js";
import { recorderQueue } from "./recorder-queue.js";
import { type StepName, saveSteps } from "./step-file.js";

/** Whether a recording's steps were saved, and where; or why not. */
type SavedSteps = { kind: "saved"; file: string; stepCount: number } | { kind: "not-saved"; reason: string };

/** A finished recording: the run captured while it went, what happened to its steps, and why it ended early, if so. */
export interface RecordedRun {
  run: Run;
  saved: SavedSteps;
  cutShort: string | undefined;
}

/** An app launched for recording, taking commands until it is finished or cancelled. */
export interface RecordingSession {
  /** Does the command on the app's screen; answers with why not once the recording has ended or `signal` aborts first. */
  send(command: RecordCommand, signal?: AbortSignal): Promise<Reply>;
  /** Ends the recording and saves its steps. */
  finish(): Promise<RecordedRun>;
  /** Ends the recording without saving its steps. */
  cancel(): void;
  /** Settles once the recording has ended, however it ended. */
  ended: Promise<RecordedRun>;
}

/**
 * Builds and launches the app like `recordLaunch`, then records the steps sent to it as `name`, capturing the lines
 * holding `tag` meanwhile. Steps are saved when it finishes, or when the app exits first; never when cancelled.
 */
export function startRecording(
  folder: string,
  tag: Tag,
  name: StepName,
  options: Omit<RecordOptions, "seconds"> = {},
): RecordingSession {
  const queue = recorderQueue();
  const cancelled = new AbortController();
  const signal = AbortSignal.any([
    cancelled.signal,
    ...(options.signal === undefined ? [] : [options.signal]),
  ]);
  // Read as the recording ends: stopping later, such as while waiting for a crash's report, doesn't cancel it.
  let isCancelled = false;
  const record: Drive<RecordingEnd> = async (app, driving) => {
    const end = await recordSteps(app, queue, driving);
    isCancelled = signal.aborted;
    return end;
  };
  const ended = driveLaunch(folder, tag, record, { ...options, signal })
    .then((driven) => keep(folder, name, driven, isCancelled))
    .catch((error: unknown) => {
      queue.close(errorText(error));
      throw error;
    })
    .finally(() => queue.close("The recording has ended."));
  // Whoever started the recording reads the outcome from `ended` or `finish`; an early failure isn't left unheard.
  ended.catch(() => undefined);
  return {
    send: (command, signal) => queue.send(command, signal),
    async finish() {
      await queue.send({ kind: "done" });
      return ended;
    },
    cancel: () => cancelled.abort(new Error("Cancelled.")),
    ended,
  };
}

async function keep(
  folder: string,
  name: StepName,
  { run, result }: DrivenRun<RecordingEnd>,
  isCancelled: boolean,
): Promise<RecordedRun> {
  const cutShort = result.kind === "cut-short" ? result.reason : undefined;
  if (isCancelled)
    return { run, saved: { kind: "not-saved", reason: "Cancelled, so no steps were saved." }, cutShort };
  if (result.steps.length === 0)
    return { run, saved: { kind: "not-saved", reason: "No steps were recorded." }, cutShort };
  const file = await saveSteps(folder, name, result.steps);
  return { run, saved: { kind: "saved", file, stepCount: result.steps.length }, cutShort };
}
