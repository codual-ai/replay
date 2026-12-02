import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { tagSchema } from "../tag.js";
import { answer, formatForAgent, type ToolReply } from "../tool-replies.js";
import type { RecordCommand, Reply } from "./record-command.js";
import { type RecordedRun, type RecordingSession, startRecording } from "./recording-session.js";
import { DIRECTIONS, stepCount, stepNameSchema } from "./step-file.js";

const NOT_RECORDING = "No recording is going; call start_recording first.";
const confirm = z
  .boolean()
  .optional()
  .describe(
    "Set only when the bug needs a risky element (delete, pay, send, sign out…); the step is saved as meant.",
  );

/**
 * Registers the recording tools: start_recording, then describe_screen, tap, type_text, start_sign_in and
 * password_step, and swipe, each recorded by what it acted on, then stop_recording. One recording at a time; it is cancelled when the server closes.
 */
export function registerStepTools(server: McpServer, folder: string): void {
  // Kept after it ends, until stop_recording reads how it went.
  let recording: { session: RecordingSession; hasEnded: boolean } | undefined;
  const send = (command: RecordCommand, { signal }: { signal: AbortSignal }) =>
    answer(async () =>
      recording === undefined
        ? failed(NOT_RECORDING)
        : replied(await recording.session.send(command, signal)),
    );
  const closing = server.server.onclose;
  server.server.onclose = () => {
    closing?.();
    recording?.session.cancel();
  };
  server.registerTool(
    "start_recording",
    {
      description:
        "Builds and launches the app on Replay's simulator, capturing the lines holding [tag], and starts recording steps as `name`: each tap, type_text and swipe you make is saved by what it acted on, so run_and_collect with `steps` can replay them. Returns the screen. Call stop_recording when the bug shows.",
      inputSchema: z.strictObject({ tag: tagSchema, name: stepNameSchema }),
    },
    ({ tag, name }, { signal }) =>
      answer(async () => {
        if (recording !== undefined && !recording.hasEnded)
          return failed("A recording is going already; call stop_recording first.");
        const started = { session: startRecording(folder, tag, name), hasEnded: false };
        recording = started;
        void started.session.ended
          .catch(() => undefined)
          .finally(() => {
            started.hasEnded = true;
          });
        // Until the app is up, cancelling the request cancels the recording.
        const cancel = () => started.session.cancel();
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
        let first: Reply;
        try {
          first = await started.session.send({ kind: "screen" });
        } finally {
          signal.removeEventListener("abort", cancel);
        }
        if (first.ok) return first.text;
        // A recording that never showed its screen is ended, so it frees the simulator for the next start.
        started.session.cancel();
        await started.session.ended.catch(() => undefined);
        if (recording === started) recording = undefined;
        return failed(first.error);
      }),
  );
  server.registerTool(
    "describe_screen",
    {
      description: "Returns what is on the recording's screen, once it is still.",
      inputSchema: z.strictObject({}),
    },
    (_request, extra) => send({ kind: "screen" }, extra),
  );
  server.registerTool(
    "tap",
    {
      description:
        "Taps the one element whose label or id is `name` on the recording's screen, and records it. Fails, recording nothing, when none or several match, or when it looks risky without `confirm`.",
      inputSchema: z.strictObject({ name: z.string().min(1), confirm }),
    },
    ({ name, confirm: isConfirmed = false }, extra) =>
      send({ kind: "tap", name, confirm: isConfirmed }, extra),
  );
  server.registerTool(
    "type_text",
    {
      description:
        "Types into the focused field on the recording's screen, and records it as written. Refused for a password field (use password_step) and for text after a return or tab, which could reach one.",
      inputSchema: z.strictObject({ text: z.string().min(1) }),
    },
    ({ text }, extra) => send({ kind: "type", text }, extra),
  );
  server.registerTool(
    "start_sign_in",
    {
      description:
        "Starts a password step: ask the person to sign in on the simulator themselves (the password, submit, and any code it asks for), then call password_step. Replay never sees, saves or types a password, and takes no screenshot meanwhile.",
      inputSchema: z.strictObject({}),
    },
    (_request, extra) => send({ kind: "sign-in" }, extra),
  );
  server.registerTool(
    "password_step",
    {
      description:
        "Records the password step once the person is past sign-in; the next step is whatever comes after it. A replay over MCP stops at this step, so suggest starting the app already signed in.",
      inputSchema: z.strictObject({}),
    },
    (_request, extra) => send({ kind: "password" }, extra),
  );
  server.registerTool(
    "swipe",
    {
      description: "Swipes on the element named `name`, or on the whole screen without one, and records it.",
      inputSchema: z.strictObject({
        direction: z.enum(DIRECTIONS),
        name: z.string().min(1).optional(),
        confirm,
      }),
    },
    ({ direction, name, confirm: isConfirmed = false }, extra) =>
      send({ kind: "swipe", direction, name, confirm: isConfirmed }, extra),
  );
  server.registerTool(
    "stop_recording",
    {
      description: "Ends the recording, saves its steps and returns the lines captured meanwhile, as a run.",
      inputSchema: z.strictObject({}),
    },
    () =>
      answer(async () => {
        const finishing = recording;
        if (finishing === undefined) return failed(NOT_RECORDING);
        // Kept until finished, so the agent hanging up meanwhile still cancels it.
        try {
          return recordedText(folder, await finishing.session.finish());
        } finally {
          if (recording === finishing) recording = undefined;
        }
      }),
  );
}

function recordedText(folder: string, { run, saved, cutShort }: RecordedRun): ToolReply {
  const savedText =
    saved.kind === "saved"
      ? `Saved ${stepCount(saved.stepCount)} in ${saved.file}; replay them with run_and_collect and steps.`
      : saved.reason;
  const ending = cutShort === undefined ? [] : [`The recording ended early: ${cutShort}`];
  return {
    text: [...ending, savedText, "", formatForAgent(folder, run)].join("\n"),
    isError: saved.kind !== "saved",
  };
}

const replied = (reply: Reply): ToolReply => (reply.ok ? reply.text : { text: reply.error, isError: true });

const failed = (text: string): ToolReply => ({ text, isError: true });
