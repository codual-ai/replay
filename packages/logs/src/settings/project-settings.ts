import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { analyticsSettingsSchema } from "../analytics/analytics-settings.js";
import { hasCode } from "../has-code.js";

/** The project's settings file, in the app's folder. */
export const SETTINGS_FILE = "replay.json";

/** A field name to hide: up to 64 letters, digits, `_`, `-` and `.`, as field names are written. */
const FIELD_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const HAS_LETTER_OR_DIGIT = /[A-Za-z0-9]/;
const MAX_HIDDEN_FIELDS = 100;
/** A settings file is a few lines; a bigger one is refused before it is read as JSON. */
const MAX_FILE_BYTES = 64 * 1024;

// The longest path macOS takes.
const MAX_FOLDER_LENGTH = 1024;
const NOT_INSIDE = "has to be a folder inside the app's folder, such as iosApp or ios/App";

/** A relative path, such as `iosApp` or `ios/App`, whose every name is a real folder name, not `.` or `..`. */
const isInsideFolder = (folder: string) =>
  !folder.includes("\u0000") &&
  folder.split("/").every((name) => name !== "" && name !== "." && name !== "..");

const iosFolder = z.string().max(MAX_FOLDER_LENGTH).refine(isInsideFolder, NOT_INSIDE);

const fieldName = z
  .string()
  .regex(FIELD_NAME, "has to be a field name: up to 64 letters, digits, _, - or .")
  .regex(HAS_LETTER_OR_DIGIT, "has to hold a letter or digit");

const settingsSchema = z.strictObject({
  network: z.boolean().optional(),
  hideFields: z
    .array(fieldName)
    .max(MAX_HIDDEN_FIELDS, `lists more than ${MAX_HIDDEN_FIELDS} fields`)
    .optional(),
  analytics: analyticsSettingsSchema.optional(),
  iosFolder: iosFolder.optional(),
});

/** What `replay.json` sets for the project; all optional. */
export type ProjectSettings = z.infer<typeof settingsSchema>;

/** The project's settings; none when there is no `replay.json`. Fails, naming each bad field, when it isn't valid. */
export async function readSettings(folder: string): Promise<ProjectSettings> {
  const text = await readSettingsText(folder);
  return text === undefined ? {} : settingsFromText(text);
}

/** The text of `replay.json`; undefined when there is none. */
export async function readSettingsText(folder: string): Promise<string | undefined> {
  return readFile(path.join(folder, SETTINGS_FILE), "utf8").catch((error: unknown) => {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  });
}

/** The settings `replay.json`'s text holds. Fails, naming each bad field, when it isn't valid. */
export function settingsFromText(text: string): ProjectSettings {
  if (Buffer.byteLength(text) > MAX_FILE_BYTES)
    throw new Error(`${SETTINGS_FILE} is too big for a settings file.`);
  const parsed = settingsSchema.safeParse(settingsJson(text));
  if (!parsed.success) throw new Error(`${SETTINGS_FILE} isn't valid:\n${describeIssues(parsed.error)}`);
  return parsed.data;
}

const JSON_ERROR_LINE = /\(line (\d+) column \d+\)/;

/** The settings file's JSON; fails, naming the line, when it isn't JSON. */
function settingsJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const line = error instanceof Error ? JSON_ERROR_LINE.exec(error.message)?.[1] : undefined;
    throw new Error(`${SETTINGS_FILE} isn't valid JSON${line === undefined ? "" : ` (line ${line})`}.`);
  }
}

export function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `- ${fieldPath(issue)}: ${issueMessage(issue)}`).join("\n");
}

function fieldPath(issue: z.core.$ZodIssue): string {
  return issue.path.length === 0 ? "(top level)" : issue.path.map(String).join(".");
}

function issueMessage(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") return `has a field it doesn't know: ${issue.keys.join(", ")}`;
  return issue.message;
}
