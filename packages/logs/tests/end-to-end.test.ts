import { describe, expect, it } from "vitest";
import { recordLaunch } from "../src/record/record-launch.js";
import { parseTag } from "../src/tag.js";

// Builds and runs a real iOS app that logs the tag with both print() and Logger, and saves the run in its .replay
// folder, so it only runs when asked:
// REPLAY_E2E_APP=/path/to/app REPLAY_E2E_TAG=CDL-1 pnpm test
const APP_FOLDER = process.env.REPLAY_E2E_APP;
const TAG = process.env.REPLAY_E2E_TAG ?? "CDL-1";
const TEN_MINUTES_MS = 600_000;
const CAPTURE_SECONDS = 20;

describe.skipIf(APP_FOLDER === undefined)("a real app on the simulator", () => {
  it(
    "captures the tagged print() and Logger lines and saves them",
    async () => {
      const run = await recordLaunch(APP_FOLDER ?? "", parseTag(TAG), { seconds: CAPTURE_SECONDS });
      expect(run.lines.map((line) => line.source)).toEqual(expect.arrayContaining(["print", "log"]));
    },
    TEN_MINUTES_MS,
  );
});
