import { z } from "zod";

const TAG = /^[A-Za-z0-9._-]{1,64}$/;

/** Words `replay logs` takes as commands, so they can't be tags. */
const COMMAND_WORDS: ReadonlySet<string> = new Set(["add", "list", "remove", "check"]);

/** A task tag such as TASK-123: letters, digits, dots, dashes and underscores only, so it is safe in a predicate. */
export const tagSchema = z
  .string()
  .regex(TAG, "A tag is 1 to 64 letters, digits, dots, dashes or underscores, such as TASK-123.")
  .refine(
    (tag) => !COMMAND_WORDS.has(tag),
    "add, list, remove and check are commands, so they can't be tags.",
  )
  .brand<"Tag">();
export type Tag = z.infer<typeof tagSchema>;

/** Checks a tag typed by the user; the error says what a tag may hold. */
export function parseTag(text: string): Tag {
  const result = tagSchema.safeParse(text);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "Invalid tag.");
  return result.data;
}

/** How the tag appears in a log line: `[TASK-123]`. */
export const marker = (tag: Tag) => `[${tag}]`;

/** True when the line holds the tag in brackets, exactly as written. */
export const hasTag = (text: string, tag: Tag) => text.includes(marker(tag));

/** A unified log predicate for lines holding the tag. A tag can't hold a quote or backslash, so it can't end the string. */
export const tagPredicate = (tag: Tag) => `eventMessage CONTAINS "${marker(tag)}"`;
