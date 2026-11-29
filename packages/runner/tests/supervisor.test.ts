import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runTool } from "../src/run-tool.js";
import { supervisedArgs } from "../src/supervisor.js";

const HANG = "setInterval(() => {}, 1000)";
// A tool that starts a helper of its own, as a build starts compilers, and prints both pids.
const TOOL_WITH_HELPER = `
  const { spawn } = require("node:child_process");
  const helper = spawn(process.execPath, ["-e", "${HANG}"], { stdio: "ignore" });
  console.log(process.pid + " " + helper.pid);
  ${HANG};
`;

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function waitUntil(condition: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return condition();
}

describe("the supervisor", () => {
  it("stops the tool and everything it started when Replay is killed outright", async () => {
    // A stand-in for Replay that starts the tool under the supervisor, then gets SIGKILL.
    const parentScript = `
      const { spawn } = require("node:child_process");
      spawn(process.execPath, JSON.parse(process.argv[1]), { stdio: ["pipe", "inherit", "inherit"] });
    `;
    const args = supervisedArgs(process.execPath, ["-e", TOOL_WITH_HELPER]);
    const parent = spawn(process.execPath, ["-e", parentScript, JSON.stringify(args)], { stdio: "pipe" });
    const pids = await new Promise<number[]>((resolve) =>
      parent.stdout.once("data", (chunk) => resolve(String(chunk).trim().split(" ").map(Number))),
    );
    expect(pids.every(isRunning)).toBe(true);
    parent.kill("SIGKILL");
    expect(await waitUntil(() => !pids.some(isRunning), 8_000)).toBe(true);
  });

  it("runs every runner command under it, so a build can't outlive Replay", async () => {
    const parentPid = await runTool(process.execPath, ["-e", "console.log(process.ppid)"], 10_000);
    expect(Number(parentPid)).not.toBe(process.pid);
  });

  it("stops a command and its helpers when the command is aborted", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "replay-supervisor-"));
    const pidFile = path.join(folder, "pids");
    const writePids = TOOL_WITH_HELPER.replace(
      "console.log(",
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, `,
    );
    const stop = new AbortController();
    const running = runTool(process.execPath, ["-e", writePids], 60_000, stop.signal);
    const pids = async () => (await readFile(pidFile, "utf8").catch(() => "")).trim().split(" ").map(Number);
    expect(await waitUntilAsync(async () => (await pids()).length === 2, 5_000)).toBe(true);
    stop.abort(new Error("Stopped."));
    await expect(running).rejects.toThrow("Stopped.");
    const started = await pids();
    expect(await waitUntil(() => !started.some(isRunning), 8_000)).toBe(true);
    await rm(folder, { recursive: true, force: true });
  });
});

async function waitUntilAsync(condition: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}
