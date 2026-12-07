import type { RunRef } from "../compare/compare-runs.js";
import { hidePersonalBody } from "../network/hide-personal-data.js";
import type { NetworkEntry } from "../network/network-entry.js";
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
const sourcesFor = (settings: AnalyticsSettings): EventSource[] => [requestEvents(settings.requests)];

/**
 * The analytics events a run's app sent, read from its saved requests as the `analytics` section of `replay.json`
 * says. Request bodies are hidden again first, as network logs are and with today's `hideFields`, so a field named
 * for personal data stays hidden whatever part of it becomes an event's properties, in runs saved before too.
 */
export async function readEvents(folder: string, ref: RunRef): Promise<RunEvents> {
  const settings = await readSettings(folder);
  if (settings.analytics === undefined)
    throw new Error(
      `${SETTINGS_FILE} has no analytics section, so Replay doesn't know which requests are events.`,
    );
  const network = await readNetwork(folder, ref);
  const kindOf = fieldKindWith(settings.hideFields ?? []);
  const evidence = { network: network.entries.map((entry) => withHiddenBody(entry, kindOf)) };
  const readings = sourcesFor(settings.analytics).map((source) => source.read(evidence));
  return {
    id: network.id,
    events: readings.flatMap((reading) => reading.events).sort((one, other) => one.sentAt - other.sentAt),
    notes: [...networkNotes(network), ...readings.flatMap((reading) => reading.notes)],
  };
}

function withHiddenBody(entry: NetworkEntry, kindOf: KindOf): NetworkEntry {
  const { body } = entry.request;
  if (body?.kind !== "text") return entry;
  const text = hidePersonalBody(body.text, { isCut: body.truncated, kindOf });
  return { ...entry, request: { ...entry.request, body: { ...body, text } } };
}
