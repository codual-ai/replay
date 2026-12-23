import { access, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

/** A file the fake tool writes, at the path the variable in its environment names. */
interface FileNamedBy {
  variable: string;
  text: string;
}

/** What a fake tool answers to calls that start with `call` (the tool's name, then its arguments). */
export interface FakeReply {
  call: readonly string[];
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Answers only the first this many matching calls; later ones get the next reply that matches. */
  onlyFirst?: number;
  /** Keeps running this long after answering, as a hung tool would. */
  hangMs?: number;
  /** Written to stdout when told to stop, as simctl names the app's process as it exits. */
  stdoutOnStop?: string;
  /** Written to stdout `laterMs` after `stdout`, as a tool that logs more later would. */
  laterStdout?: string;
  laterMs?: number;
  /** Waits for this file to exist, then writes `laterStdout` and exits: an app the test ends when it is ready. */
  exitsOnFile?: string;
  /** Writes a test plan under the call's -derivedDataPath, as building the UI-test helper does. */
  makesTestPlan?: boolean;
  /**
   * Serves the UI-test helper's requests with these screens, as the helper's test run does: each tap moves on to
   * the next screen, and every request is logged as a call `["helper", command, …]`.
   */
  helperScreens?: readonly unknown[];
  /** Writes this to the file the call's last argument names, as `simctl io screenshot` does. */
  writesLastArgument?: string;
  /** Like `writesLastArgument`, for bytes given as base64, such as a PNG. */
  writesLastArgumentBase64?: string;
  /** Writes `text` to the file the variable names, as the app writes its requests to the file Replay gives it. */
  writesFileNamedBy?: FileNamedBy | readonly FileNamedBy[];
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
const calls = fs.readFileSync(path.join(dir, "calls.log"), "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line));
const matches = (made, candidate) => candidate.call.every((part, index) => made[index] === part);
const answered = (candidate) => calls.filter((made) => matches(made, candidate)).length > candidate.onlyFirst;
const reply = replies.find((candidate) => matches(call, candidate) && !answered(candidate)) || {};
process.stdout.write(reply.stdout || "");
const writeLater = () => process.stdout.write(reply.laterStdout || "");
if (reply.exitsOnFile !== undefined) {
  const waiting = setInterval(() => {
    if (!fs.existsSync(reply.exitsOnFile)) return;
    clearInterval(waiting);
    writeLater();
  }, 10);
} else if (reply.laterStdout) setTimeout(writeLater, reply.laterMs || 0);
process.stderr.write(reply.stderr || "");
process.exitCode = reply.exitCode || 0;
if (reply.hangMs) setTimeout(() => {}, reply.hangMs);
if (reply.stdoutOnStop !== undefined)
  process.on("SIGTERM", () => process.stdout.write(reply.stdoutOnStop, () => process.exit(0)));
if (reply.writesLastArgument !== undefined) fs.writeFileSync(call[call.length - 1], reply.writesLastArgument);
if (reply.writesLastArgumentBase64 !== undefined)
  fs.writeFileSync(call[call.length - 1], Buffer.from(reply.writesLastArgumentBase64, "base64"));
for (const file of [].concat(reply.writesFileNamedBy || []))
  fs.writeFileSync(process.env[file.variable], file.text);
if (reply.makesTestPlan) {
  const products = path.join(call[call.indexOf("-derivedDataPath") + 1], "Build", "Products");
  fs.mkdirSync(products, { recursive: true });
  fs.writeFileSync(path.join(products, "Fake.xctestrun"), "");
}
if (reply.helperScreens) serveHelper(process.env.TEST_RUNNER_CODUAL_RUNNER_HELPER_DIR, reply.helperScreens);
function serveHelper(folder, screens) {
  let lastId = -1;
  let shown = 0;
  const timer = setInterval(() => {
    let request;
    try {
      request = JSON.parse(fs.readFileSync(path.join(folder, "request.json"), "utf8"));
    } catch {
      return;
    }
    if (request.id === lastId) return;
    lastId = request.id;
    const { id, command, ...rest } = request;
    fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify(["helper", command, ...Object.values(rest).map(String)]) + "\\n");
    if (command === "stop") return clearInterval(timer);
    const response = command === "describe" ? { id, screen: screens[shown] } : { id };
    if (command === "tap") shown = Math.min(shown + 1, screens.length - 1);
    fs.writeFileSync(path.join(folder, "response.tmp"), JSON.stringify(response));
    fs.renameSync(path.join(folder, "response.tmp"), path.join(folder, "response.json"));
  }, 10);
}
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

/** Building one of Replay's simulator libraries, as Xcode's compiler would: it writes the library. */
export const compiles = {
  call: ["xcrun", "--sdk", "iphonesimulator", "clang"],
  writesLastArgument: "a library",
};

export const isThere = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );
