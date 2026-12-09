import { isForm } from "../network/hide-personal-data.js";
import { jsonInValue } from "../network/json-in-value.js";
import type { NetworkEntry } from "../network/network-entry.js";
import type { KindOf } from "../network/personal-names.js";
import { MAX_BODY_BYTES } from "../network/redact-entry.js";
import type { RequestEvents } from "./analytics-settings.js";

/** The JSON text a request's events are in, or why it couldn't be found. */
type Payload = { kind: "json"; text: string } | { kind: "unreadable"; reason: string };

const JSON_START = /^\s*[[{]/;

/**
 * The JSON text the events are in: the address parameter `queryField` names, the form field `formField` names when
 * the body is a form, or else the body. A parameter or field may hold the JSON as base64.
 */
export function payloadOf(
  { url, request }: NetworkEntry,
  { formField, queryField }: RequestEvents,
  kindOf: KindOf,
): Payload {
  if (queryField !== undefined) {
    if (kindOf(queryField) === "personal")
      return unreadable(`its ${queryField} parameter is hidden as personal data.`);
    const value = queryValue(url, queryField);
    if (value === undefined) return unreadable(`its address has no ${queryField} parameter.`);
    return jsonIn(value, `its ${queryField} parameter`);
  }
  if (formField !== undefined && kindOf(formField) === "personal")
    return unreadable(`its ${formField} field is hidden as personal data.`);
  const { body } = request;
  if (body === undefined) return unreadable("it has no body.");
  if (body.kind === "binary") return unreadable("its body isn't text.");
  if (body.truncated) return unreadable(`its body was cut at ${MAX_BODY_BYTES / 1024} KB.`);
  if (JSON_START.test(body.text)) return { kind: "json", text: body.text };
  if (formField === undefined)
    return unreadable(
      isForm(body.text)
        ? "its body is a form; name the field holding the events with formField."
        : "its body isn't JSON.",
    );
  const value = new URLSearchParams(body.text).get(formField);
  if (value === null) return unreadable(`its body has no ${formField} field.`);
  return jsonIn(value, `its ${formField} field`);
}

const unreadable = (reason: string): Payload => ({ kind: "unreadable", reason });

/**
 * The parameter's value in the address's query. The query is read on its own, as the host may be hidden as personal
 * data (`http://[hidden]:3000/…`), which a URL can't hold.
 */
function queryValue(url: string, name: string): string | undefined {
  const [beforeFragment = ""] = url.split("#");
  const at = beforeFragment.indexOf("?");
  if (at === -1) return undefined;
  return new URLSearchParams(beforeFragment.slice(at + 1)).get(name) ?? undefined;
}

function jsonIn(value: string, where: string): Payload {
  const json = jsonInValue(value);
  return json === undefined
    ? unreadable(`${where} holds neither JSON nor base64 JSON.`)
    : { kind: "json", text: json.text };
}
