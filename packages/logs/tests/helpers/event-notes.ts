import type { EventNote } from "../../src/analytics/analytics-event.js";

/** Notes saying some events may be missing, as `readEvents` gives them. */
export const mayBeMissing = (...texts: string[]): EventNote[] =>
  texts.map((text) => ({ kind: "events-may-be-missing", text }));
