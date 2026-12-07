import { z } from "zod";

/** Field names joined by dots, such as `event` or `meta.stream`. */
const FIELD_PATH = /^[\w$@-]{1,64}(?:\.[\w$@-]{1,64}){0,7}$/;
const MAX_NAME_PATHS = 4;
const MAX_REQUEST_KINDS = 20;

export const fieldPath = z
  .string()
  .regex(FIELD_PATH, "has to be a field path, such as event or meta.stream: field names joined by dots");

/** How a request's JSON body holds its events: one event, an array of them, or an object with the array at `list`. */
const bodyShapeSchema = z.enum(["event", "array", "batch"]);

const requestEventsSchema = z
  .strictObject({
    urlContains: z.string().min(1).max(500),
    method: z.string().min(1).max(16).optional(),
    body: bodyShapeSchema,
    list: fieldPath.optional(),
    /** Where the event's name is; with several paths, the values found are joined by `:`. */
    name: z.union([fieldPath, z.array(fieldPath).min(1).max(MAX_NAME_PATHS)]),
    /** Where its properties are; without it, the whole event but its name. */
    properties: fieldPath.optional(),
  })
  .refine((events) => (events.body === "batch") === (events.list !== undefined), {
    message: 'names where a batch\'s events are: give it with "body": "batch", and only then',
    path: ["list"],
  });

/** Which requests carry events, and where in their bodies each event's name and properties are. */
export const analyticsSettingsSchema = z.strictObject({
  requests: z.array(requestEventsSchema).min(1).max(MAX_REQUEST_KINDS),
});

export type AnalyticsSettings = z.infer<typeof analyticsSettingsSchema>;
export type RequestEvents = z.infer<typeof requestEventsSchema>;
