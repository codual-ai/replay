// TODO: switch to @codual/runner once it is published. Copied from Constellation's runner; changes: Replay's cache folder.
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { IosApp } from "./find-app.js";
import { runTool } from "./run-tool.js";

/** Replay's own cache; builds stay here between runs so the next build is incremental. */
export const cacheDir = () =>
  process.env.REPLAY_CACHE_DIR || path.join(homedir(), "Library", "Caches", "codual-replay");
export const SIMULATOR_DESTINATION = "generic/platform=iOS Simulator";

const BUILD_TIMEOUT_MS = 30 * 60_000;
const SETTINGS_TIMEOUT_MS = 120_000;
const FOLDER_DIGEST_LENGTH = 12;

const settingsSchema = z.array(
  z.object({
    buildSettings: z.object({
      WRAPPER_EXTENSION: z.string().optional(),
      TARGET_BUILD_DIR: z.string(),
      FULL_PRODUCT_NAME: z.string(),
      PRODUCT_BUNDLE_IDENTIFIER: z.string().optional(),
    }),
  }),
);

export interface BuiltApp {
  appPath: string;
  bundleId: string;
}

/** Builds the app for the simulator into its own folder in Replay's cache. */
export async function build(app: IosApp, signal?: AbortSignal): Promise<BuiltApp> {
  const target = targetArgs(app, derivedDataFor(app.folder));
  await runTool("xcodebuild", ["build", ...target, "-quiet"], BUILD_TIMEOUT_MS, signal);
  const settingsText = await runTool(
    "xcodebuild",
    ["-showBuildSettings", "-json", ...target],
    SETTINGS_TIMEOUT_MS,
    signal,
  );
  return builtApp(settingsSchema.parse(JSON.parse(settingsText)));
}

/** What xcodebuild builds, and where: the scheme's Debug build for the simulator in `derivedData`. */
export function targetArgs(app: IosApp, derivedData: string): string[] {
  const { kind, path: containerPath } = app.container;
  const configuration = ["-scheme", app.scheme, "-configuration", "Debug"];
  return [
    `-${kind}`,
    containerPath,
    ...configuration,
    "-destination",
    SIMULATOR_DESTINATION,
    "-derivedDataPath",
    derivedData,
  ];
}

/** One build folder per app folder, named so two apps called the same never share it. */
export function derivedDataFor(folder: string): string {
  const absolute = path.resolve(folder);
  const digest = createHash("sha256").update(absolute).digest("hex").slice(0, FOLDER_DIGEST_LENGTH);
  return path.join(cacheDir(), "builds", `${path.basename(absolute)}-${digest}`);
}

/** The one app the scheme builds, read from its build settings rather than whatever the folder holds. */
export function builtApp(targets: z.infer<typeof settingsSchema>): BuiltApp {
  const apps = targets
    .map((target) => target.buildSettings)
    .filter((settings) => settings.WRAPPER_EXTENSION === "app");
  const [only, ...others] = apps;
  if (only === undefined)
    throw new Error("The scheme builds no app. Pick a scheme that builds your iOS app.");
  if (others.length > 0) {
    const names = apps.map((settings) => settings.FULL_PRODUCT_NAME).join(", ");
    throw new Error(`The scheme builds several apps (${names}). Pick a scheme that builds one.`);
  }
  if (only.PRODUCT_BUNDLE_IDENTIFIER === undefined)
    throw new Error(`${only.FULL_PRODUCT_NAME} has no bundle id.`);
  return {
    appPath: path.join(only.TARGET_BUILD_DIR, only.FULL_PRODUCT_NAME),
    bundleId: only.PRODUCT_BUNDLE_IDENTIFIER,
  };
}
