import { z } from "zod";
import { tagSchema } from "../tag.js";
import { MARKER_TEXT } from "./marker.js";

const CONTROL_CHARACTERS = /\p{Cc}/u;

const debugLogText = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .refine((text) => !CONTROL_CHARACTERS.test(text), "Keep it on one line, without control characters.")
    .refine((text) => !text.includes(MARKER_TEXT), `It can't hold ${MARKER_TEXT}.`);

export const messageSchema = debugLogText(200);

/** What add_debug_log and `replay logs add` take; a debug log prints its tag, the message, then the expression's value. */
export const debugLogRequestSchema = z.strictObject({
  tag: tagSchema,
  file: z.string().min(1).describe("The source file, from the project folder."),
  line: z
    .number()
    .int()
    .positive()
    .describe("The line, from 1, that the debug log goes above, taking its indentation."),
  expression: debugLogText(300).optional().describe("Code in the file's language whose value is logged."),
  message: messageSchema.optional(),
});
export type DebugLogRequest = z.infer<typeof debugLogRequestSchema>;
