// TODO: switch to @codual/runner once it is published. Copied from Constellation's runner; changes: `findApp` takes a signal.
import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { runTool } from "./run-tool.js";

/** An iOS app's Xcode container and the scheme that builds it. */
export interface IosApp {
  folder: string;
  container: { kind: "project" | "workspace"; path: string };
  scheme: string;
}

const LIST_TIMEOUT_MS = 120_000;
const listSchema = z.union([
  z.object({ project: z.object({ schemes: z.array(z.string()) }) }),
  z.object({ workspace: z.object({ schemes: z.array(z.string()) }) }),
]);

/** Finds the app in `folder`: its one workspace (or else its one project), and the scheme to build. */
export async function findApp(folder: string, signal?: AbortSignal): Promise<IosApp> {
  const container = await findContainer(folder);
  const listed = listSchema.parse(
    JSON.parse(await runTool("xcodebuild", listArgs(container), LIST_TIMEOUT_MS, signal)),
  );
  const schemes = "project" in listed ? listed.project.schemes : listed.workspace.schemes;
  return { folder, container, scheme: pickScheme(schemes, path.parse(container.path).name) };
}

async function findContainer(folder: string): Promise<IosApp["container"]> {
  const names = await readdir(folder);
  const workspaces = names.filter((name) => name.endsWith(".xcworkspace"));
  if (workspaces.length > 0) return { kind: "workspace", path: path.join(folder, onlyOne(workspaces)) };
  const projects = names.filter((name) => name.endsWith(".xcodeproj"));
  if (projects.length > 0) return { kind: "project", path: path.join(folder, onlyOne(projects)) };
  throw new Error("No .xcodeproj or .xcworkspace in this folder. Run this in your iOS app's folder.");
}

function onlyOne(names: readonly string[]): string {
  const [only, ...others] = names;
  if (only === undefined || others.length > 0) {
    throw new Error(`Found ${names.join(", ")}. Run this in a folder with just one.`);
  }
  return only;
}

const listArgs = (container: IosApp["container"]) => ["-list", "-json", `-${container.kind}`, container.path];

/** The only scheme, or the one named like the project when there are several. */
export function pickScheme(schemes: readonly string[], projectName: string): string {
  const [only, ...others] = schemes;
  if (only === undefined) throw new Error("The app has no scheme. Open it in Xcode once to create one.");
  if (others.length === 0) return only;
  if (schemes.includes(projectName)) return projectName;
  throw new Error(`Couldn't tell which scheme builds the app: ${schemes.join(", ")}.`);
}
