/** How long a stopped tool has to exit before it is killed. */
export const STOP_GRACE_MS = 3_000;
/** Sent to a supervisor to kill its tool at once, without the grace period. */
export const KILL_NOW = "SIGUSR2";

// The tool runs in its own process group under a small node supervisor that reads nothing from Replay but notices
// when the pipe to it closes, which happens however Replay ends, even by SIGKILL. It then stops the whole group (a
// build's compilers too), so nothing Replay starts outlives it. SIGTERM stops the group, giving it time; KILL_NOW kills
// it at once. Ctrl+C is left to Replay, which stops its tools in order.
const SUPERVISOR = `
const { spawn } = require("node:child_process");
const [tool, ...args] = process.argv.slice(1);
const child = spawn(tool, args, { stdio: ["ignore", "inherit", "inherit"], detached: true });
const signalGroup = (signal) => {
  try {
    process.kill(-child.pid, signal);
  } catch {}
};
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  signalGroup("SIGTERM");
  setTimeout(() => signalGroup("SIGKILL"), ${STOP_GRACE_MS}).unref();
};
process.stdin.on("end", stop).on("error", stop).resume();
for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, stop);
process.on("${KILL_NOW}", () => signalGroup("SIGKILL"));
process.on("SIGINT", () => {});
child.on("error", (error) => {
  process.stderr.write(error.message + "\\n");
  process.exit(127);
});
child.on("exit", (code) => {
  signalGroup("SIGKILL");
  process.exit(code ?? 1);
});
`;

/** The node arguments that run `tool` under the supervisor; its stdin must be a pipe from this process. */
export const supervisedArgs = (tool: string, args: readonly string[]) => ["-e", SUPERVISOR, tool, ...args];
