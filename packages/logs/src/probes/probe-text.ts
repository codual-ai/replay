import type { AddedProbe, ProbeList, ProbeState, ProbeStatus } from "./probes.js";

const where = ({ probe, state }: ProbeStatus) => {
  if (state.kind === "placed") return `${probe.file}:${state.line}`;
  if (state.kind === "edited") return `${probe.file}:${state.lines.join(",")}`;
  return probe.file;
};

const STATE_NOTES: Record<ProbeState["kind"], string> = {
  placed: "",
  edited: " · left in place, edited since",
  gone: " · no longer in the file",
};

/** What adding did: the probe's id, where it went and its line. */
export const addedReport = ({ probe, line, text }: AddedProbe) =>
  `Added probe ${probe.id} to ${probe.file}:${line}: ${text}`;

/** One line per probe: its id, tag and place, and a note when it isn't as added. */
export function probeList(statuses: readonly ProbeStatus[]): string {
  if (statuses.length === 0) return "No probes.";
  return statuses
    .map((status) => {
      return `${status.probe.id} · ${status.probe.tag ?? "untagged"} · ${where(status)}${STATE_NOTES[status.state.kind]}`;
    })
    .join("\n");
}

/** The probes found, then the files that couldn't be checked, then what couldn't be looked through. */
export const listReport = ({ statuses, unchecked, notes }: ProbeList) =>
  [probeList(statuses), ...unchecked, ...notes].join("\n");

/** What removing did: how many lines it deleted, the probes it left in place and why, and what it couldn't check. */
export function removalReport({ statuses, unchecked, notes }: ProbeList): string {
  const removed = statuses.filter(({ state }) => state.kind === "placed").length;
  const left = statuses.filter(({ state }) => state.kind === "edited");
  const heading = `Removed ${removed} ${removed === 1 ? "probe" : "probes"}.`;
  const leftText = left.length === 0 ? [] : ["Remove these by hand:", probeList(left)];
  return [heading, ...leftText, ...unchecked, ...notes].join("\n");
}
