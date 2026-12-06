import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { replayCacheDir } from "../../replay-runner.js";
import { toolOutput } from "../../tool-output.js";

const SOURCE = fileURLToPath(new URL("./netlog.m", import.meta.url));
const BUILD_TIMEOUT_MS = 120_000;

/**
 * The library that records the app's requests on the simulator: built from `netlog.m` with Xcode's compiler the
 * first time, signed for the simulator and kept in Replay's cache, under a name that changes with its source.
 */
export async function netlogLibrary(signal?: AbortSignal): Promise<string> {
  const source = await readFile(SOURCE);
  const version = createHash("sha256").update(source).digest("hex").slice(0, 16);
  const library = path.join(replayCacheDir(), "network", `netlog-${version}.dylib`);
  if (await isThere(library)) return library;
  await mkdir(path.dirname(library), { recursive: true });
  // Built under its own name first, so a run building it at the same time never loads half a library.
  const building = `${library}.${randomUUID()}.tmp`;
  try {
    await toolOutput("xcrun", compileArguments(building), { timeoutMs: BUILD_TIMEOUT_MS, signal });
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

const compileArguments = (output: string) => [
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
  "-framework",
  "Foundation",
  SOURCE,
  "-o",
  output,
];

const isThere = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );
