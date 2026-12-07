import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerEventsTool } from "./analytics/events-tool.js";
import { compareRuns, runRefSchema } from "./compare/compare-runs.js";
import { comparisonMarkdown } from "./compare/compare-text.js";
import { debugLogRequestSchema } from "./debug-logs/debug-log-request.js";
import { addedReport, listReport, removalReport } from "./debug-logs/debug-log-text.js";
import { addDebugLog, listDebugLogs, removeDebugLogs } from "./debug-logs/debug-logs.js";
import { LANGUAGE_NAMES } from "./debug-logs/languages.js";
import { registerNetworkTool } from "./network/network-tool.js";
import { recordAttached } from "./record/record-attached.js";
import { recordLaunch } from "./record/record-launch.js";
import { type ListedRun, listRuns, readRun, runTitle } from "./runs.js";
import { replayLaunch } from "./steps/replay-launch.js";
import { stepNameSchema } from "./steps/step-file.js";
import { registerStepTools } from "./steps/step-tools.js";
import { tagSchema } from "./tag.js";
import { answer, formatForAgent, LINES_NOTE } from "./tool-replies.js";

const MAX_SECONDS = 600;
const DEFAULT_SECONDS = 60;
const seconds = z.number().int().min(1).max(MAX_SECONDS);

/** Why attached captures miss print(): it goes to the console of whatever launched the app. */
export const ATTACH_NOTE =
  "Showing Logger, os_log and NSLog lines only: print() output from an app run in Xcode goes to Xcode's console, so log with Logger or os_log.";

/** How the agent's tools fit together, for the server's instructions. */
export const DEBUG_LOOP =
  "To see what the app does: add_debug_log for each value you need, all with one tag; run_and_collect with that tag (when the bug takes taps to reach, record them once with start_recording, tap, type_text, swipe and stop_recording, then pass their name as steps to every run_and_collect); read the lines and fix the code; repeat as needed. After the fix, run_and_collect again, then compare_runs, and put its markdown in your final message as the proof. Before finishing, always call remove_debug_logs so no debug lines are left in the code.";

/** list_runs shows at most this many runs, the newest. */
const MAX_LISTED_RUNS = 200;

/** Registers Replay's tools for the app in `folder`; every result is text, and errors come back as text too. */
export function registerTools(server: McpServer, folder: string): void {
  server.registerTool(
    "run_and_collect",
    {
      description: `Builds and launches the app on Replay's simulator and returns the lines holding [tag], from print() and the unified log, once the app exits or after \`seconds\` (default ${DEFAULT_SECONDS}). The lines are saved as a run. When the app crashes, the result names the exception and the app's top frames, and the crash report is saved with the run. Add the lines first with add_debug_log, and remove them with remove_debug_logs when done.`,
      inputSchema: z.strictObject({
        tag: tagSchema,
        seconds: seconds.optional(),
        steps: stepNameSchema
          .optional()
          .describe(
            "Steps recorded with start_recording: replays them after launch, then ends the run; it fails at the first step that can't be done.",
          ),
      }),
    },
    ({ tag, seconds, steps }, { signal }) =>
      answer(async () => {
        if (steps === undefined) {
          const run = await recordLaunch(folder, tag, { seconds: seconds ?? DEFAULT_SECONDS, signal });
          return formatForAgent(folder, run);
        }
        if (seconds !== undefined)
          throw new Error("A run with steps ends after them, so it takes no seconds.");
        const { run, result } = await replayLaunch(folder, tag, steps, { signal });
        return { text: formatForAgent(folder, run), isError: result.kind === "failed" };
      }),
  );
  server.registerTool(
    "tail",
    {
      description:
        "Reads the unified log of the app already running on the booted simulator for `seconds` and returns the lines holding [tag]. The lines are saved as a run.",
      inputSchema: z.strictObject({
        tag: tagSchema,
        seconds,
        device: z
          .string()
          .min(1)
          .optional()
          .describe("The simulator's name or UDID, when several are booted."),
      }),
    },
    ({ tag, seconds, device }, { signal }) =>
      answer(async () => {
        const run = await recordAttached(folder, tag, { seconds, signal, device });
        return `${ATTACH_NOTE} Or use run_and_collect to catch print() too.\n${formatForAgent(folder, run)}`;
      }),
  );
  server.registerTool(
    "get_run",
    {
      description: "Returns a saved run's lines, oldest first.",
      inputSchema: z.strictObject({ runId: z.number().int().positive() }),
    },
    ({ runId }) => answer(async () => formatForAgent(folder, await readRun(folder, runId))),
  );
  server.registerTool(
    "list_runs",
    {
      description: `Lists the saved runs, oldest first, for one tag or all of them; the newest ${MAX_LISTED_RUNS} at most.`,
      inputSchema: z.strictObject({ tag: tagSchema.optional() }),
    },
    ({ tag }) =>
      answer(async () => {
        const runs = await listRuns(folder, tag);
        if (runs.length === 0) return "No runs yet.";
        const shown = runs.slice(-MAX_LISTED_RUNS);
        const hidden = runs.length - shown.length;
        return [...(hidden === 0 ? [] : [`${hidden} older runs not shown.`]), ...shown.map(listedTitle)].join(
          "\n",
        );
      }),
  );
  registerCompareTool(server, folder);
  registerNetworkTool(server, folder);
  registerEventsTool(server, folder);
  registerStepTools(server, folder);
  registerDebugLogTools(server, folder);
}

function registerCompareTool(server: McpServer, folder: string): void {
  server.registerTool(
    "compare_runs",
    {
      description:
        "Compares two saved runs, by default the tag's last two, pairing lines by their label (such as `subtotal:`) rather than position. Returns markdown for a pull request: what changed, what's new, what's gone; with an analytics section in replay.json, also how often each event fired in each run. The older run is the one before. When both runs have screenshots, it also saves them side by side as one image and returns its path; local paths don't show in a pull request, so drag that file into the pull request.",
      inputSchema: z.strictObject({
        runA: runRefSchema.optional(),
        runB: runRefSchema.optional(),
        tag: tagSchema.optional(),
      }),
    },
    (request) =>
      answer(async () => {
        const comparison = await compareRuns(folder, request);
        const { image } = comparison;
        const screenshots = image.kind === "saved" ? [`Screenshots: ${path.join(folder, image.file)}`] : [];
        return [LINES_NOTE, ...screenshots, "", comparisonMarkdown(comparison)].join("\n");
      }),
  );
}

function registerDebugLogTools(server: McpServer, folder: string): void {
  server.registerTool(
    "add_debug_log",
    {
      description: `Adds one log line holding [tag] to the app's source (${LANGUAGE_NAMES}), above \`line\` and with its indentation, marked with a comment so remove_debug_logs deletes exactly it. It logs \`message\`, then the value of \`expression\` when given. Pick a line where a statement can go, such as the first line of a function or view body: Replay refuses lines inside a comment, a string or an expression it can see is unfinished, and names the nearest line it would take. Then call run_and_collect with the same tag, and remove_debug_logs before finishing.`,
      inputSchema: debugLogRequestSchema,
    },
    (request) => answer(async () => addedReport(await addDebugLog(folder, request))),
  );
  server.registerTool(
    "list_debug_logs",
    {
      description: "Lists Replay's debug logs, for one tag or all of them, and where each one is now.",
      inputSchema: z.strictObject({ tag: tagSchema.optional() }),
    },
    ({ tag }) => answer(async () => listReport(await listDebugLogs(folder, tag))),
  );
  server.registerTool(
    "remove_debug_logs",
    {
      description:
        "Deletes the lines of Replay's debug logs, for one tag or all of them; call it before finishing. Lines edited since are left in place and listed, for you to remove by hand.",
      inputSchema: z.strictObject({ tag: tagSchema.optional() }),
    },
    ({ tag }) => answer(async () => removalReport(await removeDebugLogs(folder, tag))),
  );
}

const listedTitle = (run: ListedRun) =>
  run.kind === "run" ? runTitle(run.header) : `Run ${run.id} · unreadable: ${run.reason}`;
