import { createRunner, type Runner } from "@codual/runner";

/** Replay's runner: its simulator is "Codual Replay iPhone", and builds stay in Replay's cache between runs. */
export const replayRunner = (): Runner =>
  createRunner({ name: "Replay", cacheDir: process.env.REPLAY_CACHE_DIR || undefined });
