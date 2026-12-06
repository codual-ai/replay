import { z } from "zod";

const byteCount = z.number().int().nonnegative();

/** A request's or response's body: its text, cut to a cap, or only its size when it isn't text. */
const bodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string(), bytes: byteCount, truncated: z.boolean() }),
  z.object({ kind: z.literal("binary"), bytes: byteCount }),
]);

const headersSchema = z.record(z.string(), z.string());

const outcomeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("response"),
    status: z.number().int(),
    headers: headersSchema,
    body: bodySchema.optional(),
  }),
  z.object({ kind: z.literal("failed"), error: z.string() }),
]);

/** One request the app made and what came back, whichever platform recorded it. */
export const networkEntrySchema = z.object({
  /** Milliseconds since 1970. */
  startedAt: z.number(),
  durationMs: z.number().nonnegative(),
  method: z.string(),
  url: z.string(),
  request: z.object({ headers: headersSchema, body: bodySchema.optional() }),
  outcome: outcomeSchema,
});

export type NetworkEntry = z.infer<typeof networkEntrySchema>;
export type Body = z.infer<typeof bodySchema>;
export type Headers = z.infer<typeof headersSchema>;
