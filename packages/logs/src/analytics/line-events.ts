import { redacted } from "../crash/redacted.js";
import { parseJson } from "../json.js";
import { CUT_MARK, type LogLine } from "../lines.js";
import { hideInJson } from "../network/hide-in-json.js";
import type { KindOf } from "../network/personal-names.js";
import { hidePersonalText } from "../network/personal-text.js";
import {
  type AnalyticsEvent,
  type EventNote,
  type EventSource,
  eventsMayBeMissing,
} from "./analytics-event.js";
import type { LineEvents } from "./analytics-settings.js";
import { eventOf, namePaths } from "./event-fields.js";
import { isObject } from "./field-path.js";

type LineEvent =
  | { kind: "event"; event: Pick<AnalyticsEvent, "name" | "properties"> }
  | { kind: "unreadable"; reason: string };

const NAME_THEN_REST = /^(\S+)\s*(.*)$/s;
const CUT_SHORT = "it was cut short.";

/**
 * Reads events from the run's saved log lines that `lineKinds` describe, each by the first whose marker it holds.
 * Personal data in the JSON is hidden, as `kindOf` says, before it is read. A line shows the app called its tracking
 * code, not that the event was sent.
 */
export function lineEvents(lineKinds: readonly LineEvents[], kindOf: KindOf): EventSource {
  return {
    read: ({ lines }) => {
      const events: AnalyticsEvent[] = [];
      const notes: EventNote[] = [];
      lines.forEach((line, index) => {
        const lineKind = lineKinds.find(({ marker }) => line.text.includes(marker));
        if (lineKind === undefined) return;
        const read = lineEvent(line, lineKind, kindOf);
        const number = index + 1;
        if (read.kind === "unreadable")
          notes.push(eventsMayBeMissing(`Line ${number}'s event couldn't be read: ${read.reason}`));
        else events.push({ ...read.event, sentAt: line.time, from: { kind: "line", line: number } });
      });
      return { events, notes };
    },
  };
}

function lineEvent({ text }: LogLine, lineKind: LineEvents, kindOf: KindOf): LineEvent {
  // Saved lines keep home folders, which `redacted` turns into `~`.
  const afterMarker = redacted(text.slice(text.indexOf(lineKind.marker) + lineKind.marker.length).trim());
  return lineKind.format === "name-json"
    ? nameThenJsonEvent(afterMarker, lineKind.marker, kindOf)
    : jsonEvent(afterMarker, lineKind, kindOf);
}

/** `fold_completed {"steps": 32}`: the name, then its properties as a JSON object, if any. */
function nameThenJsonEvent(text: string, marker: string, kindOf: KindOf): LineEvent {
  const [, name = "", json = ""] = NAME_THEN_REST.exec(text) ?? [];
  if (name === "") return unreadable(`it has no event name after "${marker}".`);
  const shownName = hidePersonalText(name);
  if (json === "") return { kind: "event", event: { name: shownName, properties: {} } };
  const properties = parseJson(hideInJson(json, kindOf));
  if (!isObject(properties))
    return unreadable(isCut(text) ? CUT_SHORT : "its properties aren't a JSON object.");
  return { kind: "event", event: { name: shownName, properties } };
}

/** `{"event": "fold_completed", "properties": {…}}`: the name and properties at the paths given. */
function jsonEvent(text: string, fields: Extract<LineEvents, { format: "json" }>, kindOf: KindOf): LineEvent {
  const item = parseJson(hideInJson(text, kindOf));
  if (item === undefined)
    return unreadable(isCut(text) ? CUT_SHORT : `what follows ${fields.marker} isn't JSON.`);
  const event = eventOf(item, fields);
  if (event === undefined) return unreadable(`it has no event name at ${namePaths(fields).join(", ")}.`);
  if (event.properties === undefined)
    return unreadable(`it has no object at ${fields.properties}, so no properties.`);
  return { kind: "event", event: { name: event.name, properties: event.properties } };
}

const isCut = (text: string) => text.endsWith(CUT_MARK);
const unreadable = (reason: string): LineEvent => ({ kind: "unreadable", reason });
