import { parseJson } from "../json.js";
import { hideInJson } from "../network/hide-in-json.js";
import type { NetworkEntry } from "../network/network-entry.js";
import type { KindOf } from "../network/personal-names.js";
import {
  type AnalyticsEvent,
  type EventNote,
  type EventReading,
  type EventSource,
  eventsMayBeMissing,
} from "./analytics-event.js";
import type { RequestEvents } from "./analytics-settings.js";
import { eventOf, namePaths } from "./event-fields.js";
import { isObject, valueAt } from "./field-path.js";
import { payloadOf } from "./request-payload.js";

type BodyItems = { kind: "items"; items: unknown[] } | { kind: "unreadable"; reason: string };

/**
 * Reads events from the requests that `requestKinds` describe. A request is read by the first kind it matches only,
 * so kinds that overlap never count an event twice. Personal data in the JSON is hidden, as `kindOf` says, before it
 * is read, so it is hidden however the request carried it, base64 included.
 */
export function requestEvents(requestKinds: readonly RequestEvents[], kindOf: KindOf): EventSource {
  return {
    read: ({ network }) => {
      const readings = network.flatMap((entry, index) => {
        const requestKind = requestKinds.find((each) => matches(entry, each));
        return requestKind === undefined ? [] : [requestReading(entry, index + 1, requestKind, kindOf)];
      });
      return {
        events: readings.flatMap((reading) => reading.events),
        notes: readings.flatMap((reading) => reading.notes),
      };
    },
  };
}

/** The events of request number `request`, and what in it couldn't be read. */
function requestReading(
  entry: NetworkEntry,
  request: number,
  requestKind: RequestEvents,
  kindOf: KindOf,
): EventReading {
  const body = bodyItems(entry, requestKind, kindOf);
  if (body.kind === "unreadable")
    return {
      events: [],
      notes: [eventsMayBeMissing(`Request ${request}'s events couldn't be read: ${body.reason}`)],
    };
  const read = body.items.flatMap((item) => eventOf(item, requestKind) ?? []);
  const events = read.map(
    ({ name, properties }): AnalyticsEvent => ({
      name,
      properties: properties ?? {},
      sentAt: entry.startedAt,
      from: { kind: "request", request },
    }),
  );
  const notes: EventNote[] = [];
  const unnamed = body.items.length - read.length;
  if (unnamed > 0)
    notes.push(
      eventsMayBeMissing(
        `Request ${request}: ${unnamed} of its items aren't events with a name at ${namePaths(requestKind).join(", ")}.`,
      ),
    );
  const withoutProperties = read.filter(({ properties }) => properties === undefined).length;
  if (withoutProperties > 0)
    notes.push({
      kind: "properties-may-be-missing",
      text: `Request ${request}: ${withoutProperties} of its events have no object at ${requestKind.properties}, so no properties.`,
    });
  return { events, notes };
}

const matches = (entry: NetworkEntry, { urlContains, method }: RequestEvents) =>
  entry.url.includes(urlContains) &&
  (method === undefined || entry.method.toUpperCase() === method.toUpperCase());

function bodyItems(entry: NetworkEntry, requestKind: RequestEvents, kindOf: KindOf): BodyItems {
  const payload = payloadOf(entry, requestKind, kindOf);
  if (payload.kind === "unreadable") return payload;
  const json = parseJson(hideInJson(payload.text, kindOf));
  if (json === undefined) return unreadable("its events aren't JSON.");
  if (requestKind.body === "event")
    return isObject(json) ? items([json]) : unreadable("it doesn't hold one event.");
  const { list: listPath } = requestKind;
  const list = listPath === undefined ? json : valueAt(json, listPath);
  if (Array.isArray(list)) return items(list);
  return unreadable(listPath === undefined ? "it doesn't hold an array." : `it has no array at ${listPath}.`);
}

const items = (list: unknown[]): BodyItems => ({ kind: "items", items: list });
const unreadable = (reason: string): BodyItems => ({ kind: "unreadable", reason });
