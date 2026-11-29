import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

/** What a fake tool answers to calls that start with `call` (the tool's name, then its arguments). */
export interface FakeReply {
  call: readonly string[];
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Keeps running this long after answering, as a hung tool would. */
  hangMs?: number;
  /** Written to stdout `laterMs` after `stdout`, as a tool that logs more later would. */
  laterStdout?: string;
  laterMs?: number;
}

const ORIGINAL_PATH = process.env.PATH;
const folders: string[] = [];

afterEach(async () => {
  process.env.PATH = ORIGINAL_PATH;
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

// Logs every call and answers with the first reply whose call matches; anything else succeeds silently.
const SCRIPT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = path.dirname(process.argv[1]);
const call = [path.basename(process.argv[1]), ...process.argv.slice(2)];
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify(call) + "\\n");
const replies = JSON.parse(fs.readFileSync(path.join(dir, "replies.json"), "utf8"));
const reply = replies.find((candidate) => candidate.call.every((part, index) => call[index] === part)) || {};
process.stdout.write(reply.stdout || "");
if (reply.laterStdout) setTimeout(() => process.stdout.write(reply.laterStdout), reply.laterMs || 0);
process.stderr.write(reply.stderr || "");
process.exitCode = reply.exitCode || 0;
if (reply.hangMs) setTimeout(() => {}, reply.hangMs);
`;

/** A new empty folder, removed after the test. */
export async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), "replay-test-"));
  folders.push(folder);
  return folder;
}

/** Puts fake `xcrun`, `xcodebuild` and `open` first on the PATH and returns the calls they get. */
export async function fakeTools(replies: readonly FakeReply[]): Promise<() => Promise<string[][]>> {
  const bin = await tempFolder();
  await writeFile(path.join(bin, "replies.json"), JSON.stringify(replies));
  for (const tool of ["xcrun", "xcodebuild", "open"]) {
    await writeFile(path.join(bin, tool), SCRIPT);
    await chmod(path.join(bin, tool), 0o755);
  }
  process.env.PATH = `${bin}${path.delimiter}${ORIGINAL_PATH}`;
  return async () => {
    const log = await readFile(path.join(bin, "calls.log"), "utf8").catch(() => "");
    return log
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line));
  };
}
