import path from "node:path";
import { type DebugLogRequest, messageSchema } from "./debug-log-request.js";
import { nearestAllowed, refusals } from "./insertion-points.js";
import type { Language } from "./languages.js";
import { debugLogId, markerComment } from "./marker.js";
import { lineEnding, splitLines } from "./text-lines.js";

const LEADING_SPACE = /^[ \t]*/;

/** The text with the debug log's line added above line `request.line`, and that line. */
export function insertDebugLog(
  text: string,
  request: DebugLogRequest,
  language: Language,
  taken: ReadonlySet<string>,
): { text: string; line: string; id: string } {
  const lines = splitLines(text);
  const target = lines[request.line - 1];
  if (target === undefined) throw new Error(`${request.file} has no line ${request.line}.`);
  const refused = refusals(text, lines, language.constructs);
  const refusal = refused[request.line - 1];
  if (refusal !== undefined) {
    const nearest = nearestAllowed(refused, request.line);
    const suggestion =
      nearest === undefined ? "a line where a statement can go" : `line ${nearest}, the nearest`;
    throw new Error(`Line ${request.line} of ${request.file} ${refusal}; pick ${suggestion}.`);
  }
  const label = `[${request.tag}] ${request.message ?? request.expression ?? fallbackMessage(request)}`;
  const indentation = LEADING_SPACE.exec(target.content)?.[0] ?? "";
  const statement = language.statement(label, request.expression);
  const id = debugLogId(statement, taken);
  const line = `${indentation}${statement} ${markerComment(id)}`;
  return {
    text: `${text.slice(0, target.start)}${line}${lineEnding(text)}${text.slice(target.start)}`,
    line,
    id,
  };
}

/** The file and line, or just the line when the file's name can't go in a message. */
function fallbackMessage({ file, line }: DebugLogRequest): string {
  const place = `${path.basename(file)}:${line}`;
  return messageSchema.safeParse(place).success ? place : `line ${line}`;
}
