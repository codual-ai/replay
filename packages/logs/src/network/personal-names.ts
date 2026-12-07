import { HIDDEN_MARK, hidePersonalText } from "./personal-text.js";

/** What a field's name says about its value: personal data, an ordinary id or version, or neither. */
export type FieldKind = "personal" | "ordinary" | "other";

/** Field names whose last word part alone names personal data, such as `email` or `userEmail`. */
const PERSONAL_WORDS: ReadonlySet<string> = new Set([
  "email",
  "mail",
  "phone",
  "mobile",
  "msisdn",
  "ip",
  "user",
  "username",
  "firstname",
  "lastname",
  "fullname",
  "surname",
  "nickname",
  "idfa",
  "idfv",
  "gaid",
]);

/** The word parts before a last part that make the field personal, such as `user` in `user_id`. */
const PERSONAL_PAIRS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "id",
    new Set(["user", "device", "advertising", "ad", "customer", "account", "member", "person", "profile"]),
  ],
  ["name", new Set(["first", "last", "full", "given", "family", "middle", "display", "user", "nick"])],
  ["address", new Set(["email", "mail", "ip"])],
  ["number", new Set(["phone", "mobile"])],
]);

/** Last word parts of fields that hold ids and versions, whose values aren't checked for personal-looking data. */
const ORDINARY_WORDS: ReadonlySet<string> = new Set([
  "id",
  "ids",
  "uuid",
  "guid",
  "version",
  "build",
  "hash",
]);

/** Longer names aren't split: no field named for personal data is this long. */
const MAX_NAME_LENGTH = 100;

/**
 * What a field, parameter or header's name says about its value. The name is split into lowercase word parts (at
 * `_`, `-`, `.`, spaces and camelCase), and only its last part counts, alone or with the part before it: `userId`,
 * `device_id`, `X-User-Email` and `first_name` are personal; `username_length`, `user_agent` and a plain `name`, as
 * in an event's name, aren't; `request_id` and `version` are ordinary.
 */
export function fieldKind(name: string): FieldKind {
  if (name.length > MAX_NAME_LENGTH) return "other";
  const parts = wordParts(name);
  const last = parts.at(-1) ?? "";
  const before = parts.at(-2) ?? "";
  if (PERSONAL_WORDS.has(last) || (PERSONAL_PAIRS.get(last)?.has(before) ?? false)) return "personal";
  return ORDINARY_WORDS.has(last) ? "ordinary" : "other";
}

/** A value under a field of this kind: hidden whole when personal, as it is when ordinary, else checked. */
export function hideFieldValue(kind: FieldKind, value: string): string {
  if (kind === "personal") return HIDDEN_MARK;
  return kind === "ordinary" ? value : hidePersonalText(value);
}

const CAMEL_CASE_BREAK = /([a-z\d])([A-Z])|([A-Z]+)([A-Z][a-z])/g;
const SEPARATORS = /[\s_.-]+/;

const wordParts = (name: string) =>
  name
    .replace(CAMEL_CASE_BREAK, (_, lower, upper, run, next) =>
      lower ? `${lower} ${upper}` : `${run} ${next}`,
    )
    .split(SEPARATORS)
    .filter((part) => part !== "")
    .map((part) => part.toLowerCase());
