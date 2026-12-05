import { startTool } from "@codual/runner";
import { z } from "zod";
import { exitDetail } from "./exit-detail.js";
import { adviseOnXcode } from "./xcode-advice.js";

const LIST_TIMEOUT_MS = 30_000;
const NONE_BOOTED = "No simulator is booted. Run your app on a simulator first.";

const devicesSchema = z.object({
  devices: z.record(z.string(), z.array(z.object({ udid: z.string(), name: z.string(), state: z.string() }))),
});

/**
 * The user's booted simulator, to only read its log: the one whose name or UDID is `device`, or else the only one
 * booted. Fails when none matches, or several do.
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

/** Every simulator, listed under the runner's supervisor so the list never outlives Replay. */
async function listDevices() {
  const output: string[] = [];
  const list = startTool("xcrun", ["simctl", "list", "devices", "-j"], (line) => output.push(line));
  let hasTimedOut = false;
  const timer = setTimeout(() => {
    hasTimedOut = true;
    void list.stop();
  }, LIST_TIMEOUT_MS);
  const exit = await list.exited;
  clearTimeout(timer);
  if (hasTimedOut) throw new Error(`Listing the simulators timed out after ${LIST_TIMEOUT_MS / 1000} s.`);
  if (exit.code !== 0) {
    const failure = `Couldn't list the simulators. ${exitDetail(exit)}`;
    throw new Error(adviseOnXcode("xcrun", exit.stderr) ?? failure);
  }
  return Object.values(devicesSchema.parse(JSON.parse(output.join("\n"))).devices).flat();
}
