// TODO: switch to @codual/runner once it is published. Copied from Constellation's runner; changes: the busy message names Replay,
// `hasCode` is exported, a stale lock is reclaimed under a second lock, so a live run's lock is never moved, and `tryLock`
// takes any lock file, for Replay's debug log list too.
import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const LOCK_FILE = "run.lock";
const PID = /^\d+$/;
const RECLAIM_SUFFIX = ".reclaim";
const ABANDONED_RECLAIM_MS = 10_000;
export const BUSY_MESSAGE = "Another Replay run is using the simulator. Let it finish, then try again.";

/** Claims Replay's simulator for this process, or fails while another live run holds it. Returns the release. */
export async function lockSimulator(folder: string): Promise<() => Promise<void>> {
  const release = await tryLock(path.join(folder, LOCK_FILE));
  if (release === undefined) throw new Error(BUSY_MESSAGE);
  return release;
}

/** Takes the lock file unless a live process holds it, reclaiming one a dead process left. Returns the release. */
export async function tryLock(lock: string): Promise<(() => Promise<void>) | undefined> {
  await mkdir(path.dirname(lock), { recursive: true });
  const release = () => rm(lock, { force: true });
  if (await claim(lock)) return release;
  const owner = await readOwner(lock);
  if (PID.test(owner) && isRunning(Number(owner))) return undefined;
  await removeStaleLock(lock, owner);
  return (await claim(lock)) ? release : undefined;
}

/** Takes the lock if no one holds it. It appears with this process's id already in it, so no one reads it empty. */
async function claim(lock: string): Promise<boolean> {
  const draft = `${lock}.${randomUUID()}`;
  await writeFile(draft, String(process.pid));
  try {
    await link(draft, lock);
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) return false;
    throw error;
  } finally {
    await rm(draft, { force: true });
  }
}

/**
 * Removes the dead owner's lock while holding a second lock for reclaiming, so only one run reclaims at a time. A
 * lock can only be replaced once removed, so if it still names the dead owner under that second lock, it is safe to
 * remove; a live run's lock is never touched.
 */
export async function removeStaleLock(lock: string, deadOwner: string): Promise<void> {
  const reclaiming = `${lock}${RECLAIM_SUFFIX}`;
  if (!(await claim(reclaiming))) {
    await removeIfAbandoned(reclaiming);
    return;
  }
  try {
    if ((await readOwner(lock)) === deadOwner) await rm(lock, { force: true });
  } finally {
    await rm(reclaiming, { force: true });
  }
}

/** Reclaiming takes milliseconds; a reclaim lock older than this was left by a run that died mid-way. */
async function removeIfAbandoned(reclaiming: string): Promise<void> {
  const found = await stat(reclaiming).catch(() => undefined);
  if (found !== undefined && Date.now() - found.mtimeMs > ABANDONED_RECLAIM_MS)
    await rm(reclaiming, { force: true });
}

/** Who holds the lock; empty if it was let go while we looked. */
async function readOwner(lock: string): Promise<string> {
  try {
    return (await readFile(lock, "utf8")).trim();
  } catch (error) {
    if (hasCode(error, "ENOENT")) return "";
    throw error;
  }
}

export const hasCode = (error: unknown, code: string) =>
  error instanceof Error && "code" in error && error.code === code;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}
