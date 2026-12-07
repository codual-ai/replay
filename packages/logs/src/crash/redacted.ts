import { homedir } from "node:os";
import { strings } from "./report-input.js";

const SECRET_MARK = "[secret]";
const REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/g;
/** What a folder's name stops at in text, inside a character class: a slash, a space, a quote, `)`, `:` or `;`. */
const NAME_END = String.raw`/\\\s"'):;`;
/**
 * Where a home folder's path can start: at the text's start, after a space, quote, bracket or JSON's `\n`, `\r` or
 * `\t`, or after `file://`. Never right after a character of a web address's host or path, or after a slash that
 * follows one, so `https://api.example.com/users/42` and `…/v1//users/42` keep their paths.
 */
const PATH_START = String.raw`(?<=^|[^\w.~%\\\]-]|\\[nrt])(?<![\w.~%\]-]/)`;
/** `/Users/<name>`, with its slashes plain or as JSON writes them (`\/`). */
const SOMEONES_HOME = String.raw`\\?/Users\\?/[^${NAME_END}]+`;

/**
 * The text safe to hand on, with each of `secrets` (exact values, such as a token) written as `[secret]` and
 * every home folder as `~`, so `/Users/<name>/Shop` becomes `~/Shop`. Home folders are found in upper or lower
 * case, with plain slashes or JSON's `\/`: this Mac's own by its whole path, anyone else's as `/Users/<name>`.
 *
 * Nothing is guessed. A secret that isn't listed stays, as does a user name outside a home folder's path, the
 * rest of another user's name after a space, a path written URL-encoded (`%2FUsers%2F…`), and a path inside a web
 * address, such as `https://api.example.com/users/42`. Throws when `secrets` isn't a list of strings.
 */
export function redacted(text: string, secrets: readonly string[] = []): string {
  return withoutSecrets(text, strings(secrets, "secrets")).replaceAll(homeFolders(), "~");
}

/** Every stretch of the text that a secret covers becomes one mark, so secrets that overlap leave no part behind. */
function withoutSecrets(text: string, secrets: readonly string[]): string {
  let shown = "";
  let coveredTo = 0;
  for (const [start, end] of secretRanges(text, secrets)) {
    if (start >= coveredTo) shown += `${text.slice(coveredTo, start)}${SECRET_MARK}`;
    coveredTo = Math.max(coveredTo, end);
  }
  return shown + text.slice(coveredTo);
}

/** Where each secret is in the text, as `[start, end]`, in the order they start. */
function secretRanges(text: string, secrets: readonly string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const secret of secrets) {
    if (secret === "") continue;
    for (let start = text.indexOf(secret); start !== -1; start = text.indexOf(secret, start + 1))
      ranges.push([start, start + secret.length]);
  }
  return ranges.sort(([one], [other]) => one - other);
}

/** This Mac's home folder, which may hold a space, up to the end of its name; else anyone's `/Users/<name>`. */
function homeFolders(): RegExp {
  const home = homedir();
  // A home of "/", as some containers have, names nothing to hide.
  const forms = home.length > 1 ? [home, home.replaceAll("/", "\\/")] : [];
  const own = forms.map((form) => `${form.replace(REGEX_SYNTAX, "\\$&")}(?=[${NAME_END}]|$)`);
  return new RegExp(`${PATH_START}(?:${[...own, SOMEONES_HOME].join("|")})`, "gi");
}
