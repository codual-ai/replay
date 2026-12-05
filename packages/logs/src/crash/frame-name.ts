/** The file and line a frame named `symbol (File.swift:42)` ends with; undefined when it has none. */
export function sourceOf(frame: string): string | undefined {
  const at = sourceStart(frame);
  return at === undefined ? undefined : frame.slice(at + " (".length, -")".length);
}

export function withoutSource(frame: string): string {
  return frame.slice(0, sourceStart(frame));
}

/** The frame within `maxLength`, its symbol cut short so its source stays whole when the source fits. */
export function cutFrame(frame: string, maxLength: number): string {
  if (frame.length <= maxLength) return frame;
  const symbol = withoutSource(frame);
  const source = frame.slice(symbol.length);
  if (source.length >= maxLength) return `${frame.slice(0, maxLength)}…`;
  return `${symbol.slice(0, Math.max(0, maxLength - source.length))}…${source}`;
}

/** Where ` (File.swift:42)` starts, when the frame ends with it. */
function sourceStart(frame: string): number | undefined {
  const at = frame.lastIndexOf(" (");
  return frame.endsWith(")") && at !== -1 ? at : undefined;
}
