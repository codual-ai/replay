import { redacted } from "../crash/redacted.js";
import { hidePersonalBody, hidePersonalHeader, hidePersonalUrl } from "./hide-personal-data.js";
import type { Body, Headers, NetworkEntry } from "./network-entry.js";
import { fieldKindWith, type KindOf } from "./personal-names.js";
import { hidePersonalText } from "./personal-text.js";

export const MAX_BODY_BYTES = 64 * 1024;

/**
 * The entry safe to save: the values of headers, fields and parameters named for a secret (`Authorization`,
 * `Cookie`, `password`, `access_token`, `api_key` and the like; see `fieldKind`) become `[secret]`, everything else
 * goes through `redacted` with `secrets`, personal data becomes `[hidden]` (also under the fields `hideFields`
 * names), and a text body is cut to 64 KB.
 */
export function redactEntry(
  entry: NetworkEntry,
  secrets: readonly string[],
  hideFields: readonly string[] = [],
): NetworkEntry {
  const hide = (text: string) => redacted(text, withFormSpellings(secrets));
  const kindOf = fieldKindWith(hideFields);
  const { request, outcome } = entry;
  return {
    ...entry,
    url: hidePersonalUrl(entry.url, kindOf, hide),
    request: {
      headers: redactHeaders(request.headers, hide, kindOf),
      body: redactBody(request.body, { hide, secrets, kindOf }),
    },
    outcome:
      outcome.kind === "failed"
        ? { kind: "failed", error: hidePersonalText(hide(outcome.error)) }
        : {
            ...outcome,
            headers: redactHeaders(outcome.headers, hide, kindOf),
            body: redactBody(outcome.body, { hide, secrets, kindOf }),
          },
  };
}

// Secret headers are named as secret fields are (see `fieldKind`); the iOS library (`ios/netlog.m`) hides them,
// and any header naming a token, key or secret, before anything leaves the app.
const redactHeaders = (headers: Headers, hide: (text: string) => string, kindOf: KindOf): Headers =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, hidePersonalHeader(name, hide(value), kindOf)]),
  );

interface BodyHiding {
  hide: (text: string) => string;
  secrets: readonly string[];
  kindOf: KindOf;
}

function redactBody(body: Body | undefined, { hide, secrets, kindOf }: BodyHiding): Body | undefined {
  if (body?.kind !== "text") return body;
  const whole = body.truncated ? withoutSecretStart(body.text, secrets) : body.text;
  const { text: shown, note } = hidePersonalBody(whole, { isCut: body.truncated, kindOf, redact: hide });
  const kept = Buffer.from(shown).subarray(0, MAX_BODY_BYTES);
  // A cut in the middle of a character leaves a replacement character, which is dropped.
  const text = kept.length < Buffer.byteLength(shown) ? kept.toString("utf8").replace(/�$/, "") : shown;
  const cut = { ...body, text, truncated: body.truncated || text !== shown };
  return note === undefined ? cut : { ...cut, note };
}

/** A body the app cut may end partway into a secret; the longest such start of one is dropped too. */
function withoutSecretStart(text: string, secrets: readonly string[]): string {
  const starts = secrets.flatMap((secret) =>
    Array.from({ length: secret.length - 1 }, (_, index) => secret.slice(0, index + 1)),
  );
  const longest = Math.max(0, ...starts.filter((start) => text.endsWith(start)).map((start) => start.length));
  return text.slice(0, text.length - longest);
}

/**
 * The secrets, and each holding a `+` as a form decodes it, with spaces, since a value sent in a form unescaped is
 * read that way.
 */
const withFormSpellings = (secrets: readonly string[]) =>
  secrets.flatMap((secret) => (secret.includes("+") ? [secret, secret.replaceAll("+", " ")] : [secret]));
