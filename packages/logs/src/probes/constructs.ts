/** Something in source code that can run past the end of a line: a comment or a string. */
export interface Construct {
  opener: string;
  kind: "comment" | "string";
  /** Where the construct ends, given where its opener ends; the text's length when it never closes. */
  end: (text: string, from: number) => number;
}

/** Where the line holding `from` ends, before its newline. */
const lineEnd = (text: string, from: number) => {
  const newline = text.indexOf("\n", from);
  return newline === -1 ? text.length : newline;
};

export const lineComment: Construct = { opener: "//", kind: "comment", end: lineEnd };

/** A block comment; in Swift and Kotlin they nest. */
export const blockComment = ({ nests }: { nests: boolean }): Construct => ({
  opener: "/*",
  kind: "comment",
  end: (text, from) => {
    let depth = 1;
    let index = from;
    while (index < text.length) {
      if (text.startsWith("*/", index)) {
        depth--;
        index += 2;
        if (depth === 0) return index;
      } else if (nests && text.startsWith("/*", index)) {
        depth++;
        index += 2;
      } else {
        index++;
      }
    }
    return text.length;
  },
});

interface Quote {
  opener: string;
  /** The opener when left out. */
  closer?: string;
  spansLines: boolean;
  /** Whether a backslash escapes the next character, as it does except in raw strings. */
  escapes: boolean;
}

/** A string literal; one that can't span lines ends at the line's end even when left open. */
export const quoted = ({ opener, closer = opener, spansLines, escapes }: Quote): Construct => ({
  opener,
  kind: "string",
  end: (text, from) => {
    for (let index = from; index < text.length; index++) {
      if (escapes && text[index] === "\\") index++;
      else if (!spansLines && text[index] === "\n") return index;
      else if (text.startsWith(closer, index)) return index + closer.length;
    }
    return text.length;
  },
});

/** Where a line starts: in code, or inside a comment or string opened on an earlier line. */
export type Place = "code" | Construct["kind"];

/** Where each line starts, given the lines' start offsets in order; one pass over the text. */
export function placesOf(
  text: string,
  lineStarts: readonly number[],
  constructs: readonly Construct[],
): Place[] {
  const places: Place[] = [];
  let index = 0;
  let open: { end: number; kind: Construct["kind"] } | undefined;
  for (const start of lineStarts) {
    while (index < start) {
      const construct = constructs.find(({ opener }) => text.startsWith(opener, index));
      if (construct === undefined) {
        index++;
        continue;
      }
      index = construct.end(text, index + construct.opener.length);
      open = { end: index, kind: construct.kind };
    }
    places.push(open !== undefined && open.end > start ? open.kind : "code");
  }
  return places;
}

/** Where the line comment on the line from `start` to `end` begins, given the line starts in code; undefined if none. */
export function lineCommentStart(
  text: string,
  start: number,
  end: number,
  constructs: readonly Construct[],
): number | undefined {
  let index = start;
  while (index < end) {
    const construct = constructs.find(({ opener }) => text.startsWith(opener, index));
    if (construct === lineComment) return index;
    index = construct === undefined ? index + 1 : construct.end(text, index + construct.opener.length);
  }
  return undefined;
}
