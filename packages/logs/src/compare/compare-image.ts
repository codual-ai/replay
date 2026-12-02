import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { hasCode } from "../has-code.js";
import { keepOutOfGit } from "../keep-out-of-git.js";
import { sideBySide } from "../screenshots/layout.js";
import { encodePng, type Image, readPngFile } from "../screenshots/png.js";
import { MOMENTS, type Moment, screenshotFile } from "../screenshots/run-screenshots.js";

/** The before | after image of two runs; or the runs with no screenshot, so there is none; or why it failed. */
export type ComparisonImage =
  | { kind: "saved"; file: string; moments: [Moment, Moment] }
  | { kind: "missing"; runs: number[] }
  | { kind: "failed"; reason: string };

/** A run's screenshot for the comparison: found, not there at all, or there but unreadable. */
type RunScreenshot =
  | { kind: "found"; moment: Moment; image: Image }
  | { kind: "none" }
  | { kind: "unreadable"; reason: string };

/** The two screenshots put side by side, before they're saved; or why there is no image. */
type Composed =
  | { kind: "composed"; image: Image; moments: [Moment, Moment] }
  | Exclude<ComparisonImage, { kind: "saved" }>;

const COMPARE_FOLDER = "compare";

/**
 * Puts the two runs' screenshots side by side, each at its first tagged log or, without one, its end, as
 * `.replay/compare/<before>-<after>.png`; `file` is relative to the app's folder. Without one, an image left
 * from an earlier comparison of the same runs is removed.
 */
export async function compareImage(folder: string, before: number, after: number): Promise<ComparisonImage> {
  const name = `${before}-${after}.png`;
  try {
    const file = path.join(await replaySubfolderInside(folder, COMPARE_FOLDER), name);
    await keepOutOfGit(folder);
    // A link, or an image left by an earlier comparison, would otherwise stay in its place.
    await rm(file, { force: true });
    const composed = await compose(folder, before, after);
    if (composed.kind !== "composed") return composed;
    await writeFile(file, encodePng(composed.image), { flag: "wx" });
    return { kind: "saved", file: path.join(".replay", COMPARE_FOLDER, name), moments: composed.moments };
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
}

async function compose(folder: string, before: number, after: number): Promise<Composed> {
  const screenshots = await Promise.all([readScreenshot(folder, before), readScreenshot(folder, after)]);
  const [first, second] = screenshots;
  if (first.kind === "unreadable") return { kind: "failed", reason: `Run ${before}'s ${first.reason}` };
  if (second.kind === "unreadable") return { kind: "failed", reason: `Run ${after}'s ${second.reason}` };
  if (first.kind === "none" || second.kind === "none")
    return {
      kind: "missing",
      runs: [before, after].filter((_, index) => screenshots[index]?.kind === "none"),
    };
  const image = sideBySide([
    { label: `Run ${before} · before`, image: first.image },
    { label: `Run ${after} · after`, image: second.image },
  ]);
  return { kind: "composed", image, moments: [first.moment, second.moment] };
}

/** The run's first-log screenshot, or else its end one; only a file that isn't there counts as none. */
async function readScreenshot(folder: string, id: number): Promise<RunScreenshot> {
  for (const moment of MOMENTS) {
    try {
      return {
        kind: "found",
        moment,
        image: await readPngFile(path.join(folder, screenshotFile(id, moment))),
      };
    } catch (error) {
      if (hasCode(error, "ENOENT")) continue;
      const reason = error instanceof Error ? error.message : String(error);
      return { kind: "unreadable", reason: `screenshot at ${moment}.png can't be read: ${reason}` };
    }
  }
  return { kind: "none" };
}
