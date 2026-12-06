import { z } from "zod";
import type { NetworkEntry } from "./network-entry.js";

/** A class of statuses, such as `4xx`. */
const STATUS_CLASS = /^[1-5]xx$/;

export const statusFilterSchema = z.union([
  z.number().int().min(100).max(599),
  z.string().regex(STATUS_CLASS),
]);

export const networkFilterSchema = z.strictObject({
  urlContains: z.string().min(1).optional(),
  status: statusFilterSchema.optional(),
  method: z.string().min(1).optional(),
});

/** Which requests to show: those meeting every condition given. */
export type NetworkFilter = z.infer<typeof networkFilterSchema>;

export const matchesFilter = (entry: NetworkEntry, { urlContains, status, method }: NetworkFilter) =>
  (urlContains === undefined || entry.url.includes(urlContains)) &&
  (status === undefined || hasStatus(entry, status)) &&
  (method === undefined || entry.method.toUpperCase() === method.toUpperCase());

function hasStatus({ outcome }: NetworkEntry, status: number | string): boolean {
  if (outcome.kind !== "response") return false;
  if (typeof status === "number") return outcome.status === status;
  return String(outcome.status)[0] === status[0];
}

/** Reads a status typed by the user: a code such as `404`, or a class such as `4xx`. */
export function parseStatusFilter(text: string): number | string {
  const parsed = statusFilterSchema.safeParse(/^\d+$/.test(text) ? Number(text) : text);
  if (!parsed.success)
    throw new Error(`Name a status as a code, such as 404, or a class, such as 4xx, not ${text}.`);
  return parsed.data;
}
