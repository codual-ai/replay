import { randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { replaySubfolderInside } from "../debug-logs/project-file.js";
import { hasCode } from "../has-code.js";
import { parseJson } from "../json.js";

const STEP_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_STEPS = 200;
/** The most steps a recording keeps, so its file always reads back. */
export const MAX_RECORDED_STEPS = MAX_STEPS;
const MAX_TEXT_LENGTH = 500;
const MAX_FILE_BYTES = 1_000_000;
const STEPS_FOLDER = "steps";
const FILE_VERSION = 1;

/** A name for recorded steps, such as `deck-bug`: it names their file, so it holds no dots, slashes or spaces. */
export const stepNameSchema = z
  .string()
  .regex(STEP_NAME, "A steps name is 1 to 64 letters, digits, dashes or underscores, such as deck-bug.")
  .brand<"StepName">();
export type StepName = z.infer<typeof stepNameSchema>;

const text = z.string().min(1).max(MAX_TEXT_LENGTH);

/**
 * What a step acts on, as a person would point at it: its role, its label and id as the screen reads them, and the
 * title of the screen it was on. Never a position, so a step still finds its element when the layout moves.
 */
const targetSchema = z
  .strictObject({ role: text, label: text.optional(), id: text.optional(), screen: text.optional() })
  .refine(
    (target) => target.label !== undefined || target.id !== undefined,
    "A target needs a label or an id.",
  );
export type Target = z.infer<typeof targetSchema>;

export const DIRECTIONS = ["up", "down", "left", "right"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** `confirmed` is set only when a risky element was tapped with --confirm while recording. */
const tapSchema = z.strictObject({
  action: z.literal("tap"),
  target: targetSchema,
  confirmed: z.literal(true).optional(),
});
const typeSchema = z.strictObject({ action: z.literal("type"), text });
/** Where the person typed a password on the simulator themselves: Replay never sees, saves or types it. */
const passwordSchema = z.strictObject({ action: z.literal("password") });
/** A swipe on an element, or on the whole screen when it names none. */
const swipeSchema = z.strictObject({
  action: z.literal("swipe"),
  direction: z.enum(DIRECTIONS),
  target: targetSchema.optional(),
  confirmed: z.literal(true).optional(),
});
const stepSchema = z.discriminatedUnion("action", [tapSchema, typeSchema, passwordSchema, swipeSchema]);
export type Step = z.infer<typeof stepSchema>;

const stepFileSchema = z.strictObject({
  version: z.literal(FILE_VERSION),
  steps: z.array(stepSchema).min(1).max(MAX_STEPS),
});

/** Why the step can't be saved, such as a text too long; undefined when it can. */
export function unsavableReason(step: Step): string | undefined {
  const parsed = stepSchema.safeParse(step);
  return parsed.success ? undefined : (parsed.error.issues[0]?.message ?? "not a valid step");
}

/** Checks a steps name typed by the user; the error says what a name may hold. */
export function parseStepName(name: string): StepName {
  const result = stepNameSchema.safeParse(name);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Invalid steps name.");
  return result.data;
}

/** Where the named steps live, from the project folder: `.replay/steps/<name>.json`. */
const stepsFileName = (name: StepName) => `.replay/${STEPS_FOLDER}/${name}.json`;

/** The named steps; fails plainly when there are none, or the file isn't steps Replay can follow. */
export async function readSteps(folder: string, name: StepName): Promise<Step[]> {
  const file = stepsFileName(name);
  const found = await stat(path.join(folder, file)).catch((error: unknown) => {
    throw hasCode(error, "ENOENT")
      ? new Error(`There are no steps called ${name}; record them first.`)
      : error;
  });
  // A pipe or a device would never finish reading.
  if (!found.isFile()) throw new Error(`The steps file ${name}.json isn't a regular file.`);
  // A file of 200 steps is a few dozen KB; one far bigger isn't read into memory at all.
  if (found.size > MAX_FILE_BYTES)
    throw new Error(`${file} is over ${MAX_FILE_BYTES / 1_000_000} MB, so it isn't steps.`);
  const content = await readFile(path.join(folder, file), "utf8");
  const parsed = stepFileSchema.safeParse(parseJson(content));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined || issue.path.length === 0 ? "" : ` at ${issue.path.join(".")}`;
    throw new Error(`${file} can't be read${where}: ${issue?.message ?? "not valid steps"}.`);
  }
  return parsed.data.steps;
}

/** Saves the steps as `name`, replacing any steps of that name. Written whole and moved into place. */
export async function saveSteps(folder: string, name: StepName, steps: readonly Step[]): Promise<string> {
  const content = `${JSON.stringify(stepFileSchema.parse({ version: FILE_VERSION, steps }), null, 2)}\n`;
  const stepsFolder = await replaySubfolderInside(folder, STEPS_FOLDER);
  const draft = path.join(stepsFolder, `.${name}.${randomUUID()}.draft`);
  try {
    await writeFile(draft, content, { flag: "wx" });
    await rename(draft, path.join(stepsFolder, `${name}.json`));
  } finally {
    await rm(draft, { force: true });
  }
  return stepsFileName(name);
}

/** `1 step`, `4 steps`. */
export const stepCount = (count: number) => `${count} ${count === 1 ? "step" : "steps"}`;
