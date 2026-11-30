import { lstat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { hasCode } from "../has-code.js";
import { parseLogTime } from "../unified-log.js";
import { type CrashReportFile, readCrashReport, reportBundleId } from "./crash-report.js";

/** The crash to find a report for: the app, its process, and the time it ran. */
export interface CrashRequest {
  bundleId: string;
  pid: number;
  /** From launch to exit, in milliseconds since 1970. */
  launchedAt: number;
  exitedAt: number;
}

/** The one report that matches, or why there isn't one. */
export type FoundReport =
  | { kind: "found"; report: CrashReportFile }
  | { kind: "none"; unreadable: number }
  | { kind: "ambiguous"; count: number };

/** Where the simulator writes crash reports. */
export const diagnosticReportsFolder = () => path.join(homedir(), "Library", "Logs", "DiagnosticReports");

const REPORT_FILE = /\.ips$/;
// Report and file times are to the second, and a report's time can run a moment ahead of the exit Replay saw.
const TIME_SLACK_MS = 2_000;
const POLL_MS = 1_000;

/**
 * The crash report in `folder` for this crash: by its header, for the app's bundle id; then by its body, for the
 * process and a crash time inside the run. Of other apps' reports, only the header line is parsed.
 */
export async function findCrashReport(folder: string, request: CrashRequest): Promise<FoundReport> {
  const files = await reportsSince(folder, request.launchedAt - TIME_SLACK_MS);
  const bundleIds = await Promise.all(files.map((file) => reportBundleId(file).catch(() => undefined)));
  const ours = files.filter((_, index) => bundleIds[index] === request.bundleId);
  const read = await Promise.all(ours.map((file) => readCrashReport(file).catch(() => undefined)));
  const reports = read.flatMap((report) => (report === undefined ? [] : [report]));
  const matches = reports.filter((report) => isThisCrash(report, request));
  const [only] = matches;
  if (matches.length > 1) return { kind: "ambiguous", count: matches.length };
  if (only === undefined) return { kind: "none", unreadable: read.length - reports.length };
  return { kind: "found", report: only };
}

/** Like `findCrashReport`, checking again each second for a report not written yet, until `timeoutMs` or `signal`. */
export async function waitForCrashReport(
  folder: string,
  request: CrashRequest,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal | undefined },
): Promise<FoundReport> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await findCrashReport(folder, request);
    if (found.kind !== "none" || Date.now() >= deadline || signal?.aborted) return found;
    await delay(POLL_MS, undefined, signal === undefined ? {} : { signal }).catch(() => undefined);
  }
}

function isThisCrash({ body }: CrashReportFile, { pid, launchedAt, exitedAt }: CrashRequest): boolean {
  const crashedAt = parseLogTime(body.captureTime);
  if (crashedAt === undefined || body.pid !== pid) return false;
  return crashedAt >= launchedAt - TIME_SLACK_MS && crashedAt <= exitedAt + TIME_SLACK_MS;
}

/** The `.ips` files in `folder` changed since `since`; links are passed over, so only the folder's own are read. */
async function reportsSince(folder: string, since: number): Promise<string[]> {
  const names = await readdir(folder).catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return [];
    throw error;
  });
  const files = names.filter((name) => REPORT_FILE.test(name)).map((name) => path.join(folder, name));
  const recent = await Promise.all(
    files.map(async (file) => {
      const stats = await lstat(file).catch(() => undefined);
      return stats?.isFile() && stats.mtimeMs >= since ? [file] : [];
    }),
  );
  return recent.flat();
}
