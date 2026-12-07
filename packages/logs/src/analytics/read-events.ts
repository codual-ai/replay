import type { RunRef } from "../compare/compare-runs.js";
import { NETWORK_NOTE } from "../network/network-capture.js";
import { networkNotes } from "../network/network-text.js";
import { fieldKindWith, type KindOf } from "../network/personal-names.js";
import { readNetwork } from "../network/read-network.js";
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
 * `replay.json` says; a line shows the app called its tracking code, not that the event was sent. Each JSON is hidden again before it is read, as network logs are and with today's `hideFields`, so a
 * field named for personal data stays hidden whatever part of it becomes an event's properties, in runs saved
 * before too, and in JSON a form or base64 carried.
 */
export async function readEvents(folder: string, ref: RunRef): Promise<RunEvents> {
  const settings = await readSettings(folder);
  if (settings.analytics === undefined)
    throw new Error(
      `${SETTINGS_FILE} has no analytics section, so Replay doesn't know which requests or lines are events.`,
    );
  const network = await readNetwork(folder, ref);
  const kindOf = fieldKindWith(settings.hideFields ?? []);
  const { requests, lines } = settings.analytics;
  const run = lines === undefined ? undefined : await readRun(folder, network.id);
  // Notes about missing or unreadable lines; the network's own come with the requests.
  const lineNotes = run?.notes.filter((note) => !note.startsWith(NETWORK_NOTE)) ?? [];
  const readings = sourcesFor(settings.analytics, kindOf).map((source) =>
    source.read({ network: network.entries, lines: run?.lines ?? [] }),
  );
  return {
    id: network.id,
    events: readings.flatMap((reading) => reading.events).sort((one, other) => one.sentAt - other.sentAt),
    notes: [
      ...(requests === undefined ? [] : networkNotes(network)),
      ...lineNotes,
      ...readings.flatMap((reading) => reading.notes),
    ],
  };
}
