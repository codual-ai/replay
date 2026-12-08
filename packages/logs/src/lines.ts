/** Where a line came from: the app's own output (`print`, stdout and stderr) or the unified log (`Logger`, `os_log`, `NSLog`). */
export type Source = "print" | "log";

export interface LogLine {
  /** When the line was logged, in milliseconds since 1970, or else when Replay read it. */
  time: number;
  /** True when `time` is when Replay read the line: always for `print`, and for a log line whose time is unreadable. */
  isTimeEstimated?: boolean | undefined;
  source: Source;
  text: string;
}

const MAX_TEXT_LENGTH = 1000;
/** Ends a line Replay cut at MAX_TEXT_LENGTH. */
export const CUT_MARK = "…";
// Escape sequences and other control characters would move the cursor or recolor the terminal.
const CONTROL_CHARACTERS = /[^\P{Cc}\t\n]/gu;

/** The text without control characters other than tabs and newlines. */
export const withoutControlCharacters = (text: string) => text.replace(CONTROL_CHARACTERS, "");

/** The text as Replay keeps it: no control characters, and at most MAX_TEXT_LENGTH characters. */
export function cleanText(text: string): string {
  const clean = withoutControlCharacters(text);
  return clean.length > MAX_TEXT_LENGTH ? `${clean.slice(0, MAX_TEXT_LENGTH)}${CUT_MARK}` : clean;
}

/** Both streams as one, oldest first; lines logged at the same moment keep the order they were read in. */
export const mergeByTime = (lines: readonly LogLine[]): LogLine[] =>
  [...lines].sort((left, right) => left.time - right.time);

/** One line for the terminal or the agent: local time of day (after "~" when estimated), source, text. */
export const displayLine = (line: LogLine) =>
  `${line.isTimeEstimated === true ? "~" : ""}${timeOfDay(line.time)} ${line.source.padEnd(5)} ${line.text}`;

/** The local time of day, such as `14:02:03.120`. */
export function timeOfDay(time: number): string {
  const date = new Date(time);
  const parts = [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => pad(part, 2));
  return `${parts.join(":")}.${pad(date.getMilliseconds(), 3)}`;
}

const pad = (value: number, length: number) => String(value).padStart(length, "0");
