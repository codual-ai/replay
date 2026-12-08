import { z } from "zod";

const byteCount = z.number().int().nonnegative();
/** How a body was compressed when it was sent; its text is the decoded text. */
const encodingSchema = z.enum(["gzip", "deflate"]);

/**
 * A request's or response's body: its text, cut to a cap, or only its size when it isn't text. A compressed body is
 * decoded: `bytes` is its size as sent. `note` says when it couldn't be decoded, or when a value cut short was
 * hidden whole.
 */
const bodySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    text: z.string(),
    bytes: byteCount,
    truncated: z.boolean(),
    encoding: encodingSchema.optional(),
    note: z.string().optional(),
  }),
  z.object({
    kind: z.literal("binary"),
    bytes: byteCount,
    encoding: encodingSchema.optional(),
    note: z.string().optional(),
  }),
]);

/** A compressed body as a capture hands it over, its first bytes in base64, before Replay decodes it. */
const compressedBodySchema = z.object({
  kind: z.literal("compressed"),
  encoding: encodingSchema,
  base64: z.string(),
  bytes: byteCount,
});

const headersSchema = z.record(z.string(), z.string());

/** An entry's shape, with the bodies `body` allows. */
function entrySchema<B extends z.ZodType>(body: B) {
  return z.object({
    /** Milliseconds since 1970. */
    startedAt: z.number(),
    durationMs: z.number().nonnegative(),
    method: z.string(),
    url: z.string(),
    request: z.object({ headers: headersSchema, body: body.optional() }),
    outcome: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("response"),
        status: z.number().int(),
        headers: headersSchema,
        body: body.optional(),
      }),
      z.object({ kind: z.literal("failed"), error: z.string() }),
    ]),
  });
}

/** One request the app made and what came back, whichever platform recorded it. */
export const networkEntrySchema = entrySchema(bodySchema);

/** An entry as a capture hands it over: its compressed bodies not decoded yet. */
export const capturedEntrySchema = entrySchema(z.union([bodySchema, compressedBodySchema]));

export type NetworkEntry = z.infer<typeof networkEntrySchema>;
export type CapturedEntry = z.infer<typeof capturedEntrySchema>;
export type Body = z.infer<typeof bodySchema>;
export type CompressedBody = z.infer<typeof compressedBodySchema>;
export type Headers = z.infer<typeof headersSchema>;
