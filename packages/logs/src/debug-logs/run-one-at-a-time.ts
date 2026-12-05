import { realpath } from "node:fs/promises";
import { withDebugLogLock } from "./debug-log-lock.js";

const queues = new Map<string, Promise<unknown>>();

/** Runs a project's debug log edits one at a time: in this process by a queue, and across processes by a lock. */
export const runOneAtATime = <T>(folder: string, work: () => Promise<T>) =>
  runInQueue(folder, () => withDebugLogLock(folder, work));

async function runInQueue<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const project = await realpath(folder);
  const result = (queues.get(project) ?? Promise.resolve()).then(work, work);
  queues.set(
    project,
    result.catch(() => undefined),
  );
  return result;
}
