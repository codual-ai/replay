import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { replayCacheDir } from "./replay-runner.js";
import { toolOutput } from "./tool-output.js";

const BUILD_TIMEOUT_MS = 120_000;

/** A library Replay loads into the app it launches on the simulator, from one Objective-C file. */
export interface LibrarySource {
  /** The `.m` file it's built from. */
  source: string;
  /** Its name in Replay's cache, such as `network/netlog`. */
  name: string;
  /** The frameworks it links, such as `Foundation`. */
  frameworks: readonly string[];
}

/**
 * The library built from `source` with Xcode's compiler the first time, signed for the simulator and kept in Replay's
 * cache, under a name that changes with its source and how it's built.
 */
export async function simulatorLibrary({ source, name, frameworks }: LibrarySource, signal?: AbortSignal) {
  const compile = [...compilerFlags, ...frameworks.flatMap((framework) => ["-framework", framework])];
  const version = createHash("sha256")
    .update(await readFile(source))
    .update(compile.join(" "))
    .digest("hex")
    .slice(0, 16);
  const library = path.join(replayCacheDir(), `${name}-${version}.dylib`);
  if (await exists(library)) return library;
  await mkdir(path.dirname(library), { recursive: true });
  // Built under its own name first, so a run building it at the same time never loads half a library.
  const building = `${library}.${randomUUID()}.tmp`;
  try {
    await toolOutput("xcrun", [...compile, source, "-o", building], { timeoutMs: BUILD_TIMEOUT_MS, signal });
    await toolOutput("xcrun", ["codesign", "--force", "--sign", "-", building], {
      timeoutMs: BUILD_TIMEOUT_MS,
      signal,
    });
    await rename(building, library);
  } finally {
    await rm(building, { force: true });
  }
  return library;
}

const compilerFlags = [
  "--sdk",
  "iphonesimulator",
  "clang",
  "-dynamiclib",
  "-fobjc-arc",
  "-arch",
  "arm64",
  "-arch",
  "x86_64",
  "-mios-simulator-version-min=15.0",
];

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );
