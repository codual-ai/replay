import type { RunRef } from "../compare/compare-runs.js";
import type { LogLine } from "../lines.js";
import { networkNotes } from "../network/network-text.js";
import { fieldKindWith, type KindOf } from "../network/personal-names.js";
import { type RunNetwork, readNetwork } from "../network/read-network.js";
import { readRun } from "../runs.js";
import { readSettings, SETTINGS_FILE } from "../settings/project-settings.js";
import type { AnalyticsEvent, EventSource } from "./analytics-event.js";
import type { AnalyticsSettings } from "./analytics-settings.js";
import { lineEvents } from "./line-events.js";
import { requestEvents } from "./request-events.js";

/** A saved run's analytics events, oldest first, and what couldn't be read. */
export interface RunEvents {
  id: number;
  events: AnalyticsEvent[];
  notes: string[];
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
      ...(analytics.requests === undefined ? [] : networkNotes(network)),
      ...(log?.notes ?? []),
      ...readings.flatMap((reading) => reading.notes),
    ],
  };
}

/** The run's saved lines, and its notes that aren't the network log's, such as lines that couldn't be read. */
async function savedLog(folder: string, network: RunNetwork): Promise<{ lines: LogLine[]; notes: string[] }> {
  const { lines, notes } = await readRun(folder, network.id);
  return { lines, notes: notes.filter((note) => !network.notes.includes(note)) };
}
