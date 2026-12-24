import path from "node:path";
import { blockComment, type Construct, lineComment, quoted } from "./constructs.js";

/** How a language comments, quotes and logs, as far as adding a debug log needs. */
export interface Language {
  constructs: readonly Construct[];
  /** The log statement for `label`, with the value of `expression` after it when there is one. */
  statement: (label: string, expression: string | undefined) => string;
}

/** The text as it goes inside a double-quoted string: backslashes and quotes escaped. */
const escaped = (text: string) => text.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

const SWIFT: Language = {
  constructs: [
    lineComment,
    blockComment({ nests: true }),
    quoted({ opener: '#"""', closer: '"""#', spansLines: true, escapes: false }),
    quoted({ opener: '#"', closer: '"#', spansLines: false, escapes: false }),
    quoted({ opener: '"""', spansLines: true, escapes: true }),
    quoted({ opener: '"', spansLines: false, escapes: true }),
  ],
  // `let _ =` makes the line valid inside a SwiftUI view body as well, where a bare call isn't.
  statement: (label, expression) =>
    `let _ = print("${escaped(label)}${expression === undefined ? "" : `: \\(${expression})`}")`,
};

const KOTLIN: Language = {
  constructs: [
    lineComment,
    blockComment({ nests: true }),
    quoted({ opener: '"""', spansLines: true, escapes: false }),
    quoted({ opener: '"', spansLines: false, escapes: true }),
    quoted({ opener: "'", spansLines: false, escapes: true }),
  ],
  statement: (label, expression) =>
    `println("${escaped(label).replaceAll("$", "\\$")}${expression === undefined ? "" : `: \${${expression}}`}")`,
};

const JAVA: Language = {
  constructs: [
    lineComment,
    blockComment({ nests: false }),
    quoted({ opener: '"""', spansLines: true, escapes: true }),
    quoted({ opener: '"', spansLines: false, escapes: true }),
    quoted({ opener: "'", spansLines: false, escapes: true }),
  ],
  statement: (label, expression) =>
    expression === undefined
      ? `System.out.println("${escaped(label)}");`
      : `System.out.println("${escaped(label)}: " + (${expression}));`,
};

const JAVASCRIPT: Language = {
  // Regular expression literals and quotes inside `${}` aren't followed, so a line after them may be misread.
  constructs: [
    lineComment,
    blockComment({ nests: false }),
    quoted({ opener: "`", spansLines: true, escapes: true }),
    quoted({ opener: '"', spansLines: false, escapes: true }),
    quoted({ opener: "'", spansLines: false, escapes: true }),
  ],
  statement: (label, expression) =>
    expression === undefined
      ? `console.log("${escaped(label)}");`
      : `console.log("${escaped(label)}:", ${expression});`,
};

const DART: Language = {
  constructs: [
    lineComment,
    blockComment({ nests: true }),
    ...['"""', "'''"].map((opener) =>
      quoted({ opener: `r${opener}`, closer: opener, spansLines: true, escapes: false }),
    ),
    ...['"""', "'''"].map((opener) => quoted({ opener, spansLines: true, escapes: true })),
    ...['"', "'"].map((opener) =>
      quoted({ opener: `r${opener}`, closer: opener, spansLines: false, escapes: false }),
    ),
    ...['"', "'"].map((opener) => quoted({ opener, spansLines: false, escapes: true })),
  ],
  statement: (label, expression) =>
    `print("${escaped(label).replaceAll("$", "\\$")}${expression === undefined ? "" : `: \${${expression}}`}");`,
};

const LANGUAGES: ReadonlyMap<string, Language> = new Map([
  [".swift", SWIFT],
  [".kt", KOTLIN],
  [".kts", KOTLIN],
  [".java", JAVA],
  [".dart", DART],
  ...[".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"].map(
    (extension) => [extension, JAVASCRIPT] as const,
  ),
]);

/** The languages Replay adds debug logs to, as named to users. */
export const LANGUAGE_NAMES = "Swift, Kotlin, Java, JavaScript, TypeScript or Dart";

/** The file's language by its extension, or undefined when Replay can't add debug logs to it. */
export const languageOf = (file: string) => LANGUAGES.get(path.extname(file).toLowerCase());
