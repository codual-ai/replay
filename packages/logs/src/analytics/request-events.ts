import { parseJson } from "../json.js";
import { hideInJson } from "../network/hide-in-json.js";
import type { NetworkEntry } from "../network/network-entry.js";
import type { KindOf } from "../network/personal-names.js";
import type { AnalyticsEvent, EventSource } from "./analytics-event.js";
import type { RequestEvents } from "./analytics-settings.js";
import { isObject, valueAt, withoutPaths } from "./field-path.js";
import { payloadOf } from "./request-payload.js";

type BodyItems = { kind: "items"; items: unknown[] } | { kind: "unreadable"; reason: string };

/**
 * Reads events from the requests that `kinds` describe. A request is read by the first kind it matches only, so
 * kinds that overlap never count an event twice. Personal data in the JSON is hidden, as `kindOf` says, before it is
 * read, so it is hidden however the request carried it, base64 included.
 */
export function requestEvents(kinds: readonly RequestEvents[], kindOf: KindOf): EventSource {
  return {
    read: ({ network }) => {
      const events: AnalyticsEvent[] = [];
      const notes: string[] = [];
      network.forEach((entry, index) => {
        const kind = kinds.find((each) => matches(entry, each));
        if (kind === undefined) return;
        const request = index + 1;
        const body = bodyItems(entry, kind, kindOf);
        if (body.kind === "unreadable") {
          notes.push(`Request ${request}'s events couldn't be read: ${body.reason}`);
          return;
        }
        const read = body.items.flatMap((item) => {
          const event = eventOf(item, kind);
          return event === undefined ? [] : [event];
        });
        events.push(
          ...read.map(
            ({ name, properties }): AnalyticsEvent => ({
              name,
              properties: properties ?? {},
              sentAt: entry.startedAt,
              from: { kind: "request", request },
            }),
          ),
        );
        const unnamed = body.items.length - read.length;
        if (unnamed > 0)
          notes.push(
            `Request ${request}: ${unnamed} of its items aren't events with a name at ${namePaths(kind).join(", ")}.`,
          );
        const bare = read.filter(({ properties }) => properties === undefined).length;
        if (bare > 0)
          notes.push(
            `Request ${request}: ${bare} of its events have no object at ${kind.properties}, so no properties.`,
          );
      });
      return { events, notes };
    },
  };
}

const matches = (entry: NetworkEntry, { urlContains, method }: RequestEvents) =>
  entry.url.includes(urlContains) &&
  (method === undefined || entry.method.toUpperCase() === method.toUpperCase());

function bodyItems(entry: NetworkEntry, kind: RequestEvents, kindOf: KindOf): BodyItems {
  const payload = payloadOf(entry, kind, kindOf);
  if (payload.kind === "unreadable") return payload;
  const json = parseJson(hideInJson(payload.text, kindOf));
  if (json === undefined) return unreadable("its events aren't JSON.");
  if (kind.body === "event") return isObject(json) ? items([json]) : unreadable("it doesn't hold one event.");
  const list = kind.list === undefined ? json : valueAt(json, kind.list);
  if (Array.isArray(list)) return items(list);
  return unreadable(
    kind.list === undefined ? "it doesn't hold an array." : `it has no array at ${kind.list}.`,
  );
}

const items = (list: unknown[]): BodyItems => ({ kind: "items", items: list });
const unreadable = (reason: string): BodyItems => ({ kind: "unreadable", reason });

const namePaths = ({ name }: RequestEvents) => (typeof name === "string" ? [name] : name);

/**
 * The event's name and properties, which are undefined when its `properties` path holds no object; undefined when
 * it isn't an object or has no name.
 */
function eventOf(
  item: unknown,
  kind: RequestEvents,
): { name: string; properties: Record<string, unknown> | undefined } | undefined {
  if (!isObject(item)) return undefined;
  const paths = namePaths(kind);
  const parts = paths
    .map((path) => valueAt(item, path))
    .flatMap((value) => (isNamePart(value) ? [String(value)] : []));
  if (parts.length === 0) return undefined;
  const properties =
    kind.properties === undefined ? withoutPaths(item, paths) : valueAt(item, kind.properties);
  return { name: parts.join(":"), properties: isObject(properties) ? properties : undefined };
}

const isNamePart = (value: unknown) =>
  (typeof value === "string" && value !== "") || typeof value === "number";
