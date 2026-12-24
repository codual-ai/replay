import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HELP } from "../../src/cli/reply.js";

let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "replay-cli-test-"));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/** What `replay <args>` prints and how it exits, run in the test's folder. */
function replay(...args: string[]) {
  const cli = path.join(import.meta.dirname, "..", "helpers", "run-cli.mjs");
  const flags = ["--experimental-strip-types", "--conditions=codual-replay-source", "--no-warnings", cli];
  return new Promise<{ stdout: string; stderr: string; exitCode: number | null }>((resolve) => {
    const running = execFile(process.execPath, [...flags, ...args], { cwd: folder }, (_, stdout, stderr) =>
      resolve({ stdout, stderr, exitCode: running.exitCode }),
    );
  });
}

describe("replay, given --help or wrong arguments", () => {
  it.each([
    [["logs", "--help"]],
    [["logs", "add", "-h"]],
    [["run", "TASK-1", "--help"]],
    [["compare", "-h"]],
    [["mcp", "--help"]],
  ])("shows the help for %j", async (args) => {
    expect(await replay(...args)).toEqual({ stdout: `${HELP}\n`, stderr: "", exitCode: 0 });
  });

  it.each([
    [["logs", "TASK-1", "--bogus"], "Unknown option --bogus."],
    [["logs", "list", "--bogus"], "Unknown option --bogus."],
    [["logs", "remove", "--bogus"], "Unknown option --bogus."],
    [["logs", "check", "--bogus"], "Unknown option --bogus."],
    [["mcp", "--bogus"], "Unknown option --bogus."],
    [["run", "TASK-1", "-x"], "Unknown option -x."],
    [["logs", "TASK-1", "--attach", "--device"], "--device needs a value."],
    [["compare", "1", "2", "--markdown=yes"], "--markdown takes no value."],
  ])("says what is wrong with the option in %j", async (args, problem) => {
    const stderr = `${problem} Run replay --help to see the options.\n`;
    expect(await replay(...args)).toEqual({ stdout: "", stderr, exitCode: 1 });
  });

  it.each([
    [["logs", "TASK-1", "MyAp", "--attach"]],
    [["run", "TASK-1", "MyAp", "--steps", "deck"]],
    [["compare", "1", "2", "MyAp"]],
    [["mcp", "MyAp"]],
  ])("refuses a folder that isn't there, as typed, and doesn't make it: %j", async (args) => {
    expect(await replay(...args)).toEqual({
      stdout: "",
      stderr: "There's no folder at MyAp.\n",
      exitCode: 1,
    });
    expect(await readdir(folder)).toEqual([]);
  });

  it("passes a dash-prefixed tag through -- instead of treating it as help", async () => {
    expect(await replay("run", "--steps", "deck", "--", "-h", "MyAp")).toEqual({
      stdout: "",
      stderr: "There's no folder at MyAp.\n",
      exitCode: 1,
    });
  });
});
