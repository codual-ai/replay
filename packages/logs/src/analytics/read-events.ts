import type { RunRef } from "../compare/compare-runs.js";
import type { LogLine } from "../lines.js";
import { networkGaps, noRequestsNote } from "../network/network-text.js";
import { fieldKindWith, type KindOf } from "../network/personal-names.js";
import { type RunNetwork, readNetwork } from "../network/read-network.js";
import { readRun } from "../runs.js";
import { readSettings, SETTINGS_FILE } from "../settings/project-settings.js";
import {
  type AnalyticsEvent,
  type EventNote,
  type EventSource,
  eventsMayBeMissing,
} from "./analytics-event.js";
import type { AnalyticsSettings } from "./analytics-settings.js";
import { lineEvents } from "./line-events.js";
import { requestEvents } from "./request-events.js";

/** A saved run's analytics events, oldest first, and what to know about reading them. */
export interface RunEvents {
  id: number;
  events: AnalyticsEvent[];
  notes: EventNote[];
}

/** The one place sources are chosen: the requests and the log lines `replay.json` names. */
const sourcesFor = ({ requests, lines }: AnalyticsSettings, kindOf: KindOf): EventSource[] => [
  ...(requests === undefined ? [] : [requestEvents(requests, kindOf)]),
  ...(lines === undefined ? [] : [lineEvents(lines, kindOf)]),
];

/**
 * The analytics events a run's app sent, read from its saved requests and log lines as the `analytics` section of
 * `replay.json` says; a line shows the app called its tracking code, not that the event was sent. Each JSON is hidden
 * again before it is read, as network logs are and with today's `hideFields`, so a field named for personal data
 * stays hidden whatever part of it becomes an event's properties, in runs saved before too, and in JSON a form or
 * base64 carried.
 */
export async function readEvents(folder: string, ref: RunRef): Promise<RunEvents> {
  const { analytics, hideFields = [] } = await readSettings(folder);
  if (analytics === undefined)
    throw new Error(
      `${SETTINGS_FILE} has no analytics section, so Replay doesn't know which requests or lines are events.`,
    );
  const network = await readNetwork(folder, ref);
  const log = analytics.lines === undefined ? undefined : await savedLog(folder, network);
  const evidence = { network: network.entries, lines: log?.lines ?? [] };
  const readings = sourcesFor(analytics, fieldKindWith(hideFields)).map((source) => source.read(evidence));
  return {
    id: network.id,
    events: readings.flatMap((reading) => reading.events).sort((one, other) => one.sentAt - other.sentAt),
    notes: [
      ...network.passedOver.map(infoNote),
      ...(analytics.requests === undefined ? [] : requestNotes(network)),
      ...(log?.notes ?? []).map(eventsMayBeMissing),
      ...readings.flatMap((reading) => reading.notes),
    ],
  };
}

/** Whether some requests may be missing, or else, when there are none at all, that the run made none. */
function requestNotes(network: RunNetwork): EventNote[] {
  const gaps = networkGaps(network);
  if (gaps.length > 0) return gaps.map(eventsMayBeMissing);
  return network.entries.length === 0 ? [infoNote(noRequestsNote(network.id))] : [];
}

const infoNote = (text: string): EventNote => ({ kind: "info", text });

/**
 * The run's saved lines, and its notes that aren't the network log's, such as lines that couldn't be read. The run's
 * file doesn't say which of these could hide lines, so each is taken to.
 */
async function savedLog(folder: string, network: RunNetwork): Promise<{ lines: LogLine[]; notes: string[] }> {
  const { lines, notes } = await readRun(folder, network.id);
  return { lines, notes: notes.filter((note) => !network.notes.includes(note)) };
}
