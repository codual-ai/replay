import { mkdir } from "node:fs/promises";
import path from "node:path";
import { vi } from "vitest";
import { type FakeReply, tempFolder } from "./fake-tools.js";

export const SIMULATOR_NAME = "Codual Replay iPhone";
export const OWN_UDID = "OWN-UDID";
export const BUNDLE_ID = "com.example.shop";
export const LOG_BANNER = 'Filtering the log data using "composedMessage CONTAINS "[TASK-123]""';

interface Device {
  udid: string;
  name: string;
  state: "Booted" | "Shutdown";
}

/** `simctl list devices -j` answering with these devices. */
export const listedDevices = (devices: readonly Device[]): FakeReply => ({
  call: ["xcrun", "simctl", "list", "devices"],
  stdout: JSON.stringify({
    devices: { "iOS-18-6": devices.map((device) => ({ ...device, isAvailable: true })) },
  }),
});

/** One unified log event as `log stream --style ndjson` writes it. */
export const logEvent = (eventMessage: string, timestamp: string) =>
  JSON.stringify({ eventMessage, timestamp, processID: 42, subsystem: "shop" });

/**
 * A unified log stream on simulator `udid` that writes its banner and these events, then keeps running as the real
 * one does.
 */
export const logStream = (events: readonly string[], udid = OWN_UDID): FakeReply => ({
  call: ["xcrun", "simctl", "spawn", udid, "log", "stream"],
  stdout: [LOG_BANNER, ...events].map((line) => `${line}\n`).join(""),
  hangMs: 60_000,
});

/** What a launch reply writes for an app whose requests Replay's network library watches. */
export const NETWORK_WATCHED = {
  variable: "SIMCTL_CHILD_CODUAL_REPLAY_NETLOG",
  text: '{"netlog":"watching"}\n',
};

/** An app folder with a project, and the fake replies that build it and give Replay its own simulator. */
export async function buildableApp(): Promise<{ folder: string; replies: FakeReply[] }> {
  const folder = await tempFolder();
  await mkdir(path.join(folder, "Shop.xcodeproj"));
  vi.stubEnv("REPLAY_CACHE_DIR", await tempFolder());
  // The runner keeps its lock under the home folder; a home of the test's own keeps a real run's lock out of it.
  vi.stubEnv("HOME", await tempFolder());
  const settings = [
    {
      buildSettings: {
        WRAPPER_EXTENSION: "app",
        TARGET_BUILD_DIR: "/build",
        FULL_PRODUCT_NAME: "Shop.app",
        PRODUCT_BUNDLE_IDENTIFIER: BUNDLE_ID,
      },
    },
  ];
  const replies: FakeReply[] = [
    listedDevices([
      { udid: "USERS-UDID", name: "iPhone 16 Pro", state: "Booted" },
      { udid: OWN_UDID, name: SIMULATOR_NAME, state: "Shutdown" },
    ]),
    { call: ["xcodebuild", "-list"], stdout: JSON.stringify({ project: { schemes: ["Shop"] } }) },
    { call: ["xcodebuild", "-showBuildSettings"], stdout: JSON.stringify(settings) },
    { call: ["xcrun", "--sdk", "iphonesimulator", "clang"], writesLastArgument: "a library" },
  ];
  return { folder, replies };
}
