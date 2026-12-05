import { groupBy } from "../group-by.js";
import { lineCommentStart, placesOf } from "./constructs.js";
import type { Language } from "./languages.js";
import { markerComment, readMarker } from "./marker.js";
import { splitLines } from "./text-lines.js";

/** A line carrying a debug log's marker as its trailing comment. */
export interface MarkedLine {
  id: string;
  line: number;
  content: string;
  /** Whether the code before the marker is exactly the statement Replay wrote with it. */
  isAsWritten: boolean;
}

/**
 * The text's lines of code whose trailing comment is a debug log's marker, by the debug log's id; a marker inside a string or
 * a comment doesn't count.
 */
export function markedLines(text: string, language: Language): Map<string, MarkedLine[]> {
  const lines = splitLines(text);
  const candidates = lines.flatMap((line, index) => {
    const marker = readMarker(line.content);
    return marker === undefined ? [] : [{ ...marker, index, line }];
  });
  if (candidates.length === 0) return new Map();
  const places = placesOf(
    text,
    lines.map(({ start }) => start),
    language.constructs,
  );
  const marked = candidates.filter(({ id, index, line }) => {
    if (places[index] !== "code") return false;
    const commentStart = lineCommentStart(
      text,
      line.start,
      line.start + line.content.length,
      language.constructs,
    );
    return (
      commentStart !== undefined &&
      text.slice(commentStart, line.start + line.content.length).trimEnd() === markerComment(id)
    );
  });
  return groupBy(
    marked.map(({ id, index, line, isAsWritten }) => ({
      id,
      line: index + 1,
      content: line.content,
      isAsWritten,
    })),
    ({ id }) => id,
  );
}
