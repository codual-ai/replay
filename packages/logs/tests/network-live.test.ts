import { execFile } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "node:tls";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { startSimulatorNetworkCapture } from "../src/network/ios/simulator-network-capture.js";
import type { NetworkActivity, NetworkCapture } from "../src/network/network-capture.js";
import { tempFolder } from "./helpers/fake-tools.js";

// Builds a small app, runs it on a booted simulator of yours without and then with Replay's network library, and
// checks that it behaves the same and that its requests are recorded. It needs the internet, so it only runs when
// asked, with a simulator you can spare: REPLAY_NETWORK_SIMULATOR=<udid> pnpm test network-live
const UDID = process.env.REPLAY_NETWORK_SIMULATOR;
const BUNDLE_ID = "ai.codual.netcheck";
const FIXTURE = path.join(import.meta.dirname, "fixtures", "network-app");
const TOOL_TIMEOUT_MS = 120_000;
const FIVE_MINUTES_MS = 300_000;
const ACTIVITY_POLL_MS = 100;
const run = promisify(execFile);

describe.skipIf(UDID === undefined)("the network library in a real app", () => {
  it(
    "records the app's requests, secret headers hidden, and which are under way, without changing what the app sees",
    async () => {
      const udid = UDID ?? "";
      await installApp(udid);
      const environment = { PINNED_SUBJECT: await serverName("httpbin.org") };
      const without = await launchApp(udid, environment);
      const { lines: watched, activity, reading } = await launchCaptured(udid, environment);
      const entries = reading.kind === "recorded" ? reading.entries : [];

      // The app's two overlapping requests show as 2 under way, then 1 once the shorter one ends.
      const overlap = activity.findIndex(
        (seen, index) => seen.inFlight === 2 && activity[index + 1]?.inFlight === 1,
      );
      expect(overlap).toBeGreaterThanOrEqual(0);
      expect(activity[overlap + 1]?.changedAt).toBeGreaterThan(activity[overlap]?.changedAt ?? Infinity);
      expect(activity.at(-1)?.inFlight).toBe(0);

      expect(watched).toEqual(without);
      expect(without).toContain("PINNED OTHER NSURLErrorDomain -999");
      expect(without).toContain("WS ping");
      const post = entries.find((entry) => entry.method === "POST" && entry.request.body?.kind === "text");
      expect(post?.request.headers.Authorization).toBe("[secret]");
      expect(entries.map((entry) => entry.url)).toEqual(
        expect.arrayContaining(["https://httpbin.org/get?item=42", "https://httpbin.org/bytes/100"]),
      );
      expect(
        entries.some(
          (entry) => entry.request.body?.kind === "text" && entry.request.body.text === "uploaded",
        ),
      ).toBe(true);
      const deflated = entries.find(
        (entry) => entry.request.body?.kind === "text" && entry.request.body.encoding === "deflate",
      );
      expect(deflated?.request.body).toMatchObject({ text: '{"event":"compressed_open"}' });
      const gzipped = entries.find((entry) => entry.url === "https://httpbin.org/gzip");
      expect(gzipped?.outcome).toMatchObject({ body: { kind: "text" } });
      expect(entries.some((entry) => entry.url.startsWith("wss:"))).toBe(false);
    },
    FIVE_MINUTES_MS,
  );
});

type Watched = Extract<NetworkActivity, { kind: "watched" }>;

/**
 * One launch with Replay's network library: the app's lines, what was recorded, and each change in its requests under
 * way that was seen while it ran and after it quit. The capture is stopped however the launch ends.
 */
async function launchCaptured(udid: string, environment: Record<string, string>) {
  const capture = await startSimulatorNetworkCapture();
  const watching = watchActivity(capture);
  try {
    const lines = await launchApp(udid, { ...environment, ...capture.environment });
    const activity = await watching.stop();
    return { lines, activity, reading: await capture.stop() };
  } catch (error) {
    await watching.stop().catch(() => undefined);
    await capture.stop().catch(() => undefined);
    throw error;
  }
}

/** Reads the capture's activity every ACTIVITY_POLL_MS until stopped, keeping each change once, oldest first. */
function watchActivity(capture: NetworkCapture) {
  let isWatching = true;
  const seen: Watched[] = [];
  const keep = (activity: NetworkActivity) => {
    const last = seen.at(-1);
    if (activity.kind !== "watched") return;
    if (last?.inFlight === activity.inFlight && last.changedAt === activity.changedAt) return;
    seen.push(activity);
  };
  const poll = async () => {
    while (isWatching) {
      keep(await capture.readActivity());
      await delay(ACTIVITY_POLL_MS);
    }
    keep(await capture.readActivity());
  };
  // Settled at once, so a failed read waits for `stop` instead of going unhandled during the launch.
  const watching = poll().then(
    () => ({ kind: "done" as const }),
    (error: unknown) => ({ kind: "failed" as const, error }),
  );
  return {
    stop: async () => {
      isWatching = false;
      const ended = await watching;
      if (ended.kind === "failed") throw ended.error;
      return seen;
    },
  };
}

async function installApp(udid: string): Promise<void> {
  const app = path.join(await tempFolder(), "NetApp.app");
  await mkdir(app);
  await copyFile(path.join(FIXTURE, "Info.plist"), path.join(app, "Info.plist"));
  const swiftc = ["--sdk", "iphonesimulator", "swiftc", "-parse-as-library"];
  const target = ["-target", "arm64-apple-ios17.0-simulator"];
  await tool([...swiftc, ...target, path.join(FIXTURE, "main.swift"), "-o", path.join(app, "NetApp")]);
  await tool(["codesign", "--force", "--sign", "-", app]);
  await tool(["simctl", "install", udid, app]);
}

/** The app's [NETCHECK] lines from one launch, with these variables added to its environment. */
async function launchApp(udid: string, environment: Record<string, string>): Promise<string[]> {
  const child = Object.fromEntries(
    Object.entries(environment).map(([name, value]) => [`SIMCTL_CHILD_${name}`, value]),
  );
  const launch = ["simctl", "launch", "--console-pty", "--terminate-running-process", udid, BUNDLE_ID];
  const output = await tool(launch, { ...process.env, ...child });
  return output
    .split(/\r?\n/)
    .filter((line) => line.startsWith("[NETCHECK] "))
    .map((line) => line.slice("[NETCHECK] ".length));
}

async function tool(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const { stdout } = await run("xcrun", args, { env, timeout: TOOL_TIMEOUT_MS });
  return stdout;
}

/** The name on the server's certificate, which the app's pinned session accepts and no other. */
function serverName(host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(443, host, { servername: host }, () => {
      resolve(String(socket.getPeerCertificate().subject.CN));
      socket.end();
    });
    socket.on("error", reject);
  });
}
