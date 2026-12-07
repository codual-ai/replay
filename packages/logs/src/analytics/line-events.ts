import { redacted } from "../crash/redacted.js";
import { parseJson } from "../json.js";
import type { LogLine } from "../lines.js";
import { hideInJson } from "../network/hide-in-json.js";
import type { KindOf } from "../network/personal-names.js";
import { hidePersonalText } from "../network/personal-text.js";
import type { AnalyticsEvent, EventSource } from "./analytics-event.js";
import type { LineEvents } from "./analytics-settings.js";
import { eventOf, namePaths } from "./event-fields.js";
import { isObject } from "./field-path.js";

type LineEvent =
  | { kind: "event"; event: Pick<AnalyticsEvent, "name" | "properties"> }
  | { kind: "unreadable"; reason: string };

/** A saved line is cut at this mark; JSON cut short can't be read. */
const CUT_MARK = "…";
const NAME_THEN_REST = /^(\S+)\s*(.*)$/s;

/**
 * Reads events from the run's saved log lines that `kinds` describe, each by the first kind whose marker it holds.
 * Personal data in the JSON is hidden, as `kindOf` says, before it is read. A line shows the app called its tracking
 * code, not that the event was sent.
 */
export function lineEvents(kinds: readonly LineEvents[], kindOf: KindOf): EventSource {
  return {
    read: ({ lines }) => {
      const events: AnalyticsEvent[] = [];
      const notes: string[] = [];
      lines.forEach((line, index) => {
        const kind = kinds.find(({ marker }) => line.text.includes(marker));
        if (kind === undefined) return;
        const read = lineEvent(line, kind, kindOf);
        const number = index + 1;
        if (read.kind === "unreadable") notes.push(`Line ${number}'s event couldn't be read: ${read.reason}`);
        else events.push({ ...read.event, sentAt: line.time, from: { kind: "line", line: number } });
      });
      return { events, notes };
    },
  };
}

function lineEvent({ text }: LogLine, kind: LineEvents, kindOf: KindOf): LineEvent {
  // Saved lines keep home folders, which `redacted` turns into `~`.
  const rest = redacted(text.slice(text.indexOf(kind.marker) + kind.marker.length).trim());
  const isCut = rest.endsWith(CUT_MARK);
  if (kind.format === "name-json") {
    const [, name = "", json = ""] = NAME_THEN_REST.exec(rest) ?? [];
    if (name === "") return unreadable(`it has no event name after "${kind.marker}".`);
    if (json === "") return { kind: "event", event: { name: hidePersonalText(name), properties: {} } };
    const properties = parseJson(hideInJson(json, kindOf));
    if (!isObject(properties))
      return unreadable(isCut ? "it was cut short." : "its properties aren't a JSON object.");
    return { kind: "event", event: { name: hidePersonalText(name), properties } };
  }
  const item = parseJson(hideInJson(rest, kindOf));
  if (item === undefined)
    return unreadable(isCut ? "it was cut short." : `what follows ${kind.marker} isn't JSON.`);
  const event = eventOf(item, kind);
  if (event === undefined) return unreadable(`it has no event name at ${namePaths(kind).join(", ")}.`);
  if (event.properties === undefined)
    return unreadable(`it has no object at ${kind.properties}, so no properties.`);
  return { kind: "event", event: { name: event.name, properties: event.properties } };
}

const unreadable = (reason: string): LineEvent => ({ kind: "unreadable", reason });
