import { z } from "zod";

/** Field names joined by dots, such as `event` or `meta.stream`. */
const FIELD_PATH = /^[\w$@-]{1,64}(?:\.[\w$@-]{1,64}){0,7}$/;
/** A form field or address parameter, such as `data`. */
const PARAMETER_NAME = /^[\w.-]{1,64}$/;
const MAX_NAME_PATHS = 4;
const MAX_REQUEST_KINDS = 20;
const MAX_LINE_KINDS = 20;
const MAX_MARKER_LENGTH = 64;

export const fieldPath = z
  .string()
  .regex(FIELD_PATH, "has to be a field path, such as event or meta.stream: field names joined by dots");

/** Where an event's name is; with several paths, the values found are joined by `:`. */
const namePathsSchema = z.union([fieldPath, z.array(fieldPath).min(1).max(MAX_NAME_PATHS)]);

/** How the JSON holds its events: one event, an array of them, or an object with the array at `list`. */
const bodyShapeSchema = z.enum(["event", "array", "batch"]);

const parameterName = z
  .string()
  .regex(PARAMETER_NAME, "has to be a field name: up to 64 letters, digits, _, - or .");

/** What a kind of request reads, its preset filled in. */
export interface RequestEvents {
  urlContains: string;
  method?: string | undefined;
  body: z.infer<typeof bodyShapeSchema>;
  list?: string | undefined;
  name: string | string[];
  properties?: string | undefined;
  formField?: string | undefined;
  queryField?: string | undefined;
}

const PRESET_NAMES = ["event-properties-array"] as const;

/**
 * Shapes many analytics libraries send, named by their data. `event-properties-array`: an array of
 * `{"event": …, "properties": {…}}`, sent as the JSON body, or in the form field `data` as JSON or base64 JSON.
 */
const PRESETS: Readonly<Record<(typeof PRESET_NAMES)[number], Partial<RequestEvents>>> = {
  "event-properties-array": { body: "array", name: "event", properties: "properties", formField: "data" },
};

const requestEventsInput = z.strictObject({
  urlContains: z.string().min(1).max(500),
  method: z.string().min(1).max(16).optional(),
  /** Fills in the fields below for a common shape; any given here win. */
  preset: z.enum(PRESET_NAMES).optional(),
  body: bodyShapeSchema.optional(),
  list: fieldPath.optional(),
  name: namePathsSchema.optional(),
  /** Where its properties are; without it, the whole event but its name. */
  properties: fieldPath.optional(),
  /** When the body is a form, the field holding the JSON, plain or base64. */
  formField: parameterName.optional(),
  /** The address parameter holding the JSON, plain or base64, read instead of the body. */
  queryField: parameterName.optional(),
});

const requestEventsSchema = requestEventsInput.transform((input, context): RequestEvents => {
  const { preset, ...own } = input;
  const presetFields = preset === undefined ? {} : PRESETS[preset];
  const body = own.body ?? presetFields.body;
  const name = own.name ?? presetFields.name;
  const fields = {
    urlContains: own.urlContains,
    method: own.method,
    list: own.list ?? presetFields.list,
    properties: own.properties ?? presetFields.properties,
    formField: own.formField ?? presetFields.formField,
    queryField: own.queryField ?? presetFields.queryField,
  };
  const problem = (message: string, path: string) => {
    context.addIssue({ code: "custom", message, path: [path] });
    return z.NEVER;
  };
  if (body === undefined)
    return problem('is needed, unless a preset gives it: "event", "array" or "batch"', "body");
  if (name === undefined)
    return problem("is needed, unless a preset gives it: where each event's name is", "name");
  if ((body === "batch") !== (fields.list !== undefined))
    return problem('names where a batch\'s events are: give it with "body": "batch", and only then', "list");
  if (fields.formField !== undefined && fields.queryField !== undefined)
    return problem("reads the address instead of the body, so it goes without formField", "queryField");
  return { ...fields, body, name };
});

const markerSchema = z.string().min(1).max(MAX_MARKER_LENGTH);

/**
 * Log lines that print an event, after `marker`: `json`, an object with the name and properties at these paths, or
 * `name-json`, the name, then a JSON object of its properties, if any.
 */
const lineEventsSchema = z.discriminatedUnion("format", [
  z.strictObject({
    marker: markerSchema,
    format: z.literal("json"),
    name: namePathsSchema,
    properties: fieldPath.optional(),
  }),
  z.strictObject({ marker: markerSchema, format: z.literal("name-json") }),
]);

/** Which requests and log lines carry events, and where in them each event's name and properties are. */
export const analyticsSettingsSchema = z
  .strictObject({
    requests: z.array(requestEventsSchema).min(1).max(MAX_REQUEST_KINDS).optional(),
    lines: z.array(lineEventsSchema).min(1).max(MAX_LINE_KINDS).optional(),
  })
  .refine((settings) => settings.requests !== undefined || settings.lines !== undefined, {
    message: "names requests or lines that carry events",
  });

export type LineEvents = z.infer<typeof lineEventsSchema>;

export type AnalyticsSettings = z.infer<typeof analyticsSettingsSchema>;
