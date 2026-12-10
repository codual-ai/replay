import { z } from "zod";
import { withoutControlCharacters } from "../lines.js";
import { type NetworkEntry, networkEntrySchema } from "../network/network-entry.js";
import { redactEntry } from "../network/redact-entry.js";

/** A summary shows at most this many of the app's requests, its last. */
const MAX_CALLS = 5;
/** Each response body is cut to this many characters. */
const MAX_BODY_LENGTH = 600;
const CUT_MARK = "…";

const entriesSchema = z.array(networkEntrySchema);

/** The option's value once checked; throws an error naming the option when it isn't a list of requests. */
export function networkEntries(value: unknown): NetworkEntry[] {
  const parsed = entriesSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new Error(
    "The option networkCalls isn't valid: it has to be a list of the requests a network capture read.",
  );
}

/**
 * The app's last requests that fit in `maxLength`, oldest first: each its method, status and address, then what came
 * back on one line, cut short. A request is shown whole or not at all, so a response never loses its request; the
 * newest is always shown, its response cut further when it alone is too long. Secrets and personal data are hidden
 * as a saved run's network log hides them, and `hide` is applied to each request's text.
 */
export function networkCalls(
  entries: readonly NetworkEntry[],
  {
    secrets,
    hide,
    maxLength,
  }: { secrets: readonly string[]; hide: (text: string) => string; maxLength: number },
): string {
  // Requests that started in the same millisecond keep the order they were recorded in.
  const newestFirst = entries
    .map((entry, order) => ({ entry, order }))
    .toSorted((a, b) => b.entry.startedAt - a.entry.startedAt || b.order - a.order)
    .slice(0, MAX_CALLS)
    .map(({ entry }) => hide(callText(redactEntry(entry, secrets))));
  const [newest, ...older] = newestFirst;
  if (newest === undefined) return "";
  const shown = [cut(newest, maxLength)];
  let length = shown[0]?.length ?? 0;
  for (const call of older) {
    length += call.length + 1;
    if (length > maxLength) break;
    shown.unshift(call);
  }
  return shown.join("\n");
}

/** The request on one line, then its response on the next; each value on one line, so none can pose as another. */
function callText({ method, url, outcome }: NetworkEntry): string {
  const request = `${oneLine(method)} ${outcome.kind === "failed" ? "failed" : outcome.status} ${oneLine(url)}`;
  if (outcome.kind === "failed") return `${request}: ${oneLine(outcome.error)}`;
  const { body } = outcome;
  if (body === undefined) return request;
  if (body.kind === "binary") return `${request}\n  response: ${body.bytes} bytes, not text`;
  // A body the capture cut short ends with the mark too, so it never reads as whole.
  const text = cut(oneLine(body.text), MAX_BODY_LENGTH);
  return `${request}\n  response: ${body.truncated && !text.endsWith(CUT_MARK) ? `${text}${CUT_MARK}` : text}`;
}

/**
 * The text on one line, its whitespace runs made one space, except inside double quotes, so a JSON string's value
 * stays as it was. Pretty-printed JSON reads the same and takes far less room.
 */
function oneLine(text: string): string {
  let result = "";
  let isInString = false;
  let isEscaped = false;
  for (const character of text) {
    if (isInString) {
      if (isEscaped) isEscaped = false;
      else if (character === "\\") isEscaped = true;
      else if (character === '"') isInString = false;
      result += isLineBreak(character) ? " " : character;
    } else if (/\s/.test(character)) {
      if (!result.endsWith(" ")) result += " ";
    } else {
      if (character === '"') isInString = true;
      result += character;
    }
  }
  return withoutControlCharacters(result.trim());
}

const isLineBreak = (character: string) => character === "\n" || character === "\r";

const cut = (text: string, maxLength: number) =>
  text.length <= maxLength ? text : `${text.slice(0, maxLength - CUT_MARK.length)}${CUT_MARK}`;
