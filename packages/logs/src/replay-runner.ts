import { homedir } from "node:os";
import path from "node:path";
import { createRunner, type Runner } from "@codual/runner";

/** Where Replay keeps builds between runs. */
export const replayCacheDir = () =>
  process.env.REPLAY_CACHE_DIR || path.join(homedir(), "Library", "Caches", "codual-replay");

/** Replay's runner: its simulator is "Codual Replay iPhone", and builds stay in Replay's cache between runs. */
export const replayRunner = (): Runner => createRunner({ name: "Replay", cacheDir: replayCacheDir() });
