/** One line of a text: where it starts, where its line ending ends, and its content without the ending. */
export interface TextLine {
  start: number;
  end: number;
  content: string;
}

/** The text's lines, each with its own ending; a last line without one is still a line. */
export function splitLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1;
    const content = text.slice(start, newline === -1 ? end : newline);
    lines.push({ start, end, content: content.endsWith("\r") ? content.slice(0, -1) : content });
    start = end;
  }
  return lines;
}

/** The ending the text's first line uses, so an added line matches the file; `\n` when it has none. */
export function lineEnding(text: string): string {
  const newline = text.indexOf("\n");
  return newline > 0 && text[newline - 1] === "\r" ? "\r\n" : "\n";
}
