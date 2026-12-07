import { parseJson } from "../json.js";
import type { NetworkEntry } from "../network/network-entry.js";
import { MAX_BODY_BYTES } from "../network/redact-entry.js";
import type { AnalyticsEvent, EventSource } from "./analytics-event.js";
import type { RequestEvents } from "./analytics-settings.js";
import { isObject, valueAt, withoutPaths } from "./field-path.js";

type BodyItems = { kind: "items"; items: unknown[] } | { kind: "unreadable"; reason: string };

/**
 * Reads events from the requests that `kinds` describe. A request is read by the first kind it matches only, so
 * kinds that overlap never count an event twice.
 */
export function requestEvents(kinds: readonly RequestEvents[]): EventSource {
  return {
    read: ({ network }) => {
      const events: AnalyticsEvent[] = [];
      const notes: string[] = [];
      network.forEach((entry, index) => {
        const kind = kinds.find((each) => matches(entry, each));
        if (kind === undefined) return;
        const request = index + 1;
        const body = bodyItems(entry, kind);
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

function bodyItems({ request }: NetworkEntry, kind: RequestEvents): BodyItems {
  const { body } = request;
  if (body === undefined) return unreadable("it has no body.");
  if (body.kind === "binary") return unreadable("its body isn't text; it may be compressed.");
  if (body.truncated) return unreadable(`its body was cut at ${MAX_BODY_BYTES / 1024} KB.`);
  const json = parseJson(body.text);
  if (json === undefined) return unreadable("its body isn't JSON.");
  if (kind.body === "event") return isObject(json) ? items([json]) : unreadable("its body isn't one event.");
  const list = kind.list === undefined ? json : valueAt(json, kind.list);
  if (Array.isArray(list)) return items(list);
  return unreadable(
    kind.list === undefined ? "its body isn't an array." : `its body has no array at ${kind.list}.`,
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
