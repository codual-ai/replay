import type { RunRef } from "../compare/compare-runs.js";
import { networkNotes } from "../network/network-text.js";
import { fieldKindWith, type KindOf } from "../network/personal-names.js";
import { readNetwork } from "../network/read-network.js";
import { readSettings, SETTINGS_FILE } from "../settings/project-settings.js";
import type { AnalyticsEvent, EventSource } from "./analytics-event.js";
import type { AnalyticsSettings } from "./analytics-settings.js";
import { requestEvents } from "./request-events.js";

/** A saved run's analytics events, oldest first, and what couldn't be read. */
export interface RunEvents {
  id: number;
  events: AnalyticsEvent[];
  notes: string[];
}

/** The one place sources are chosen: for now, the requests `replay.json` names. */
const sourcesFor = (settings: AnalyticsSettings, kindOf: KindOf): EventSource[] => [
  requestEvents(settings.requests, kindOf),
];

/**
 * The analytics events a run's app sent, read from its saved requests as the `analytics` section of `replay.json`
 * says. Each request's JSON is hidden again before it is read, as network logs are and with today's `hideFields`, so a
 * field named for personal data stays hidden whatever part of it becomes an event's properties, in runs saved
 * before too, and in JSON a form or base64 carried.
 */
export async function readEvents(folder: string, ref: RunRef): Promise<RunEvents> {
  const settings = await readSettings(folder);
  if (settings.analytics === undefined)
    throw new Error(
      `${SETTINGS_FILE} has no analytics section, so Replay doesn't know which requests are events.`,
    );
  const network = await readNetwork(folder, ref);
  const kindOf = fieldKindWith(settings.hideFields ?? []);
  const readings = sourcesFor(settings.analytics, kindOf).map((source) =>
    source.read({ network: network.entries }),
  );
  return {
    id: network.id,
    events: readings.flatMap((reading) => reading.events).sort((one, other) => one.sentAt - other.sentAt),
    notes: [...networkNotes(network), ...readings.flatMap((reading) => reading.notes)],
  };
}
