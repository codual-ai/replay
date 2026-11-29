// TODO: switch to @codual/runner once it is published. Copied from Constellation's runner; changes: Replay's
// simulator name, signals for `ownSimulator`, and `show`, `install`, `terminate` and `bootedSimulator` for Replay.
import { z } from "zod";
import type { BuiltApp } from "./build.js";
import { runTool } from "./run-tool.js";

/** Replay only ever boots, installs on or launches apps on the simulator with this name. */
export const SIMULATOR_NAME = "Codual Replay iPhone";
const DEVICE_TYPE = "iPhone 16";

// Booting a fresh simulator and first installs take minutes; a hung command still fails instead of waiting forever.
const SIMCTL_TIMEOUT_MS = 300_000;
const SDK_TIMEOUT_MS = 30_000;

const devicesSchema = z.object({
  devices: z.record(
    z.string(),
    z.array(z.object({ udid: z.string(), name: z.string(), state: z.string(), isAvailable: z.boolean() })),
  ),
});
const runtimeSchema = z.object({
  identifier: z.string(),
  version: z.string(),
  isAvailable: z.boolean(),
  platform: z.string(),
  supportedDeviceTypes: z.array(z.object({ name: z.string(), identifier: z.string() })),
});
const runtimesSchema = z.object({ runtimes: z.array(runtimeSchema) });
export type Runtime = z.infer<typeof runtimeSchema>;

const simctl = (args: readonly string[], signal?: AbortSignal) =>
  runTool("xcrun", ["simctl", ...args], SIMCTL_TIMEOUT_MS, signal);

/** The UDID of Replay's own simulator, created the first time. */
export async function ownSimulator(signal?: AbortSignal): Promise<string> {
  const devices = await listDevices(signal);
  const existing = devices.find((device) => device.name === SIMULATOR_NAME && device.isAvailable);
  if (existing !== undefined) return existing.udid;
  const { runtimes } = runtimesSchema.parse(JSON.parse(await simctl(["list", "runtimes", "-j"], signal)));
  const sdkVersion = await runTool(
    "xcrun",
    ["--sdk", "iphonesimulator", "--show-sdk-version"],
    SDK_TIMEOUT_MS,
    signal,
  );
  const runtime = pickRuntime(runtimes, sdkVersion.trim());
  const deviceType = runtime.supportedDeviceTypes.find((type) => type.name === DEVICE_TYPE);
  if (deviceType === undefined)
    throw new Error(`The iOS ${runtime.version} simulator has no ${DEVICE_TYPE}.`);
  return (await simctl(["create", SIMULATOR_NAME, deviceType.identifier, runtime.identifier], signal)).trim();
}

/** The newest installed iOS runtime this Xcode can test on: one no newer than its SDK's major version. */
export function pickRuntime(runtimes: readonly Runtime[], sdkVersion: string): Runtime {
  const sdkMajor = majorVersion(sdkVersion);
  const usable = runtimes
    .filter((runtime) => runtime.isAvailable && runtime.platform === "iOS")
    .filter((runtime) => majorVersion(runtime.version) <= sdkMajor)
    .sort((left, right) => right.version.localeCompare(left.version, "en", { numeric: true }));
  const [newest] = usable;
  if (newest === undefined)
    throw new Error(`No iOS ${sdkMajor} simulator is installed. Add one in Xcode's settings.`);
  return newest;
}

const majorVersion = (version: string) => Number(version.split(".")[0]);

async function listDevices(signal?: AbortSignal) {
  const { devices } = devicesSchema.parse(JSON.parse(await simctl(["list", "devices", "-j"], signal)));
  return Object.values(devices).flat();
}

const STATUS_BAR = ["--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100"];

/** Boots the simulator if needed, waits for it, and fixes the status bar so screenshots only differ by screen. */
export async function boot(udid: string, signal?: AbortSignal): Promise<void> {
  await simctl(["bootstatus", udid, "-b"], signal);
  await simctl(["status_bar", udid, "override", ...STATUS_BAR], signal);
}

/** Shows the simulator in the Simulator app, so the flow can be tried by hand. */
export async function show(udid: string, signal?: AbortSignal): Promise<void> {
  await runTool("open", ["-a", "Simulator", "--args", "-CurrentDeviceUDID", udid], SDK_TIMEOUT_MS, signal);
}

export async function install(udid: string, app: BuiltApp, signal?: AbortSignal): Promise<void> {
  await simctl(["install", udid, app.appPath], signal);
}

/** Quits the app; fails when it isn't running. */
export async function terminate(udid: string, bundleId: string): Promise<void> {
  await simctl(["terminate", udid, bundleId]);
}

/**
 * The booted simulator to read logs from: the one whose name or UDID is `device`, or else the only one booted.
 * Fails when none matches, or several do.
 */
export async function bootedSimulator(device?: string): Promise<string> {
  const booted = (await listDevices()).filter((candidate) => candidate.state === "Booted");
  const matches =
    device === undefined
      ? booted
      : booted.filter((candidate) => candidate.udid === device || candidate.name === device);
  const [only, ...others] = matches;
  if (only === undefined) {
    throw new Error(device === undefined ? NONE_BOOTED : `No booted simulator is called ${device}.`);
  }
  if (others.length > 0) {
    const names = matches.map((candidate) => `${candidate.name} (${candidate.udid})`).join(", ");
    throw new Error(`Several simulators are booted: ${names}. Pick one with --device <udid>.`);
  }
  return only.udid;
}

const NONE_BOOTED = "No simulator is booted. Run your app on a simulator first.";
