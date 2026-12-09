import { timeOfDay, withoutControlCharacters } from "../lines.js";
import type { Body, Headers, NetworkEntry } from "./network-entry.js";
import { matchesFilter, type NetworkFilter } from "./network-filter.js";
import type { RunNetwork } from "./read-network.js";

/** A request in a run, with its number there, counting from 1, so filtering doesn't renumber it. */
interface NumberedEntry {
  number: number;
  entry: NetworkEntry;
}

/**
 * A run's requests that meet `filter`, one line each: number, time, method, status, duration and address. Notes
 * come first: why there are none, or how many couldn't be read. With `maxRequests`, the rest are counted, not shown.
 */
export function networkList(network: RunNetwork, filter: NetworkFilter, maxRequests = Infinity): string[] {
  const matching = numbered(network).filter(({ entry }) => matchesFilter(entry, filter));
  const shown = matching.slice(0, maxRequests);
  const hidden = matching.length - shown.length;
  return [
    ...networkNotes(network),
    ...(network.entries.length > 0 && matching.length === 0
      ? [`No request in run ${network.id} matches.`]
      : []),
    ...shown.map(requestLine),
    ...(hidden === 0 ? [] : [`${hidden} more not shown; narrow them with the filters.`]),
  ];
}

/** One request of the run in full: its line, then its headers and bodies. */
export function networkRequest(network: RunNetwork, number: number): string[] {
  const found = numbered(network).find((each) => each.number === number);
  if (found === undefined) throw new Error(`Run ${network.id} has no request ${number}.`);
  const { request, outcome } = found.entry;
  const response = outcome.kind === "response" ? outcome : undefined;
  return [
    requestLine(found),
    ...headerLines("request", request.headers),
    ...bodyLines("request", request.body),
    ...(response === undefined
      ? []
      : [...headerLines("response", response.headers), ...bodyLines("response", response.body)]),
  ].map(withoutControlCharacters);
}

/** The filtered entries themselves, for a program to read. */
export const matchingEntries = (network: RunNetwork, filter: NetworkFilter) =>
  network.entries.filter((entry) => matchesFilter(entry, filter));

/** What to know before reading the requests: notes from recording them, or that the run made none. */
export function networkNotes(network: RunNetwork): string[] {
  const all = [...network.passedOver, ...networkGaps(network)];
  return network.entries.length === 0 && all.length === 0 ? [noRequestsNote(network.id)] : all;
}

/** Notes saying some of the run's requests may be missing: from recording them, or saved ones that can't be read. */
export const networkGaps = ({ unreadable, notes }: RunNetwork): string[] => [
  ...notes,
  ...(unreadable === 0 ? [] : [`${unreadable} saved requests couldn't be read.`]),
];

export const noRequestsNote = (id: number) => `Run ${id} made no requests.`;

const numbered = ({ entries }: RunNetwork): NumberedEntry[] =>
  entries.map((entry, index) => ({ number: index + 1, entry }));

function requestLine({ number, entry }: NumberedEntry): string {
  const { outcome } = entry;
  const ending = outcome.kind === "response" ? String(outcome.status) : "failed";
  const error = outcome.kind === "failed" ? ` (${outcome.error})` : "";
  const parts = [
    `#${number}`,
    timeOfDay(entry.startedAt),
    entry.method,
    ending,
    `${Math.round(entry.durationMs)} ms`,
  ];
  return withoutControlCharacters(`${parts.join(" ")} ${entry.url}${error}`);
}

const headerLines = (side: string, headers: Headers) =>
  Object.entries(headers).map(([name, value]) => `${side} header ${name}: ${value}`);

function bodyLines(side: string, body: Body | undefined): string[] {
  if (body === undefined) return [];
  const sent = body.encoding === undefined ? `${body.bytes} bytes` : `${body.bytes} bytes ${body.encoding}`;
  if (body.kind === "binary")
    return [`${side} body: ${sent}, not text${body.note === undefined ? "" : `. ${body.note}`}`];
  const cut = body.truncated ? ", cut at 64 KB" : "";
  const note = body.note === undefined ? "" : ` ${body.note}`;
  return [`${side} body (${sent}${cut}):${note}`, body.text];
}
