/** A log line split into what it reports (its label) and what it found (its value). */
export interface ReadLine {
  text: string;
  /** `subtotal:` in `subtotal: 42.0`; for a line with no `:` or `=`, its text with each number as `#`. */
  label: string;
  /** `42.0` in `subtotal: 42.0`; for a line with no `:` or `=`, its whole text. */
  value: string;
}

/** A label found in both runs whose value changed. */
export interface ChangedLine {
  label: string;
  before: ReadLine;
  after: ReadLine;
}

/** Two runs' lines paired by label: what changed, what only one run has, and what stayed the same. */
export interface LineComparison {
  changed: ChangedLine[];
  onlyBefore: ReadLine[];
  onlyAfter: ReadLine[];
  unchanged: ReadLine[];
}

const LABELED = /^([^:=]*[:=])(.*)$/s;
const SPACES = /\s+/g;
const SPACE_BEFORE_SEPARATOR = / (?=[:=]$)/;
// What changes from run to run in a line without a label: UUIDs, hex, long ids and numbers.
const VARYING =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b0x[0-9a-f]+\b|\b(?=[a-z]*\d)[a-z0-9]{12,}\b|[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi;

/** Splits a line at its first `:` or `=`; without one, its numbers and ids are what changes. */
export function readLine(text: string): ReadLine {
  const labeled = LABELED.exec(text);
  if (labeled?.[1] === undefined || labeled[2] === undefined)
    return { text, label: text.replace(VARYING, "#"), value: text };
  const label = labeled[1].replace(SPACES, " ").trim().replace(SPACE_BEFORE_SEPARATOR, "");
  return { text, label, value: labeled[2].trim() };
}

/**
 * Pairs each line before with a line after holding the same label, not the same position. Within a label, equal
 * values pair first, so a line that disappears doesn't shift the rest; the others pair in order.
 */
export function compareLines(before: readonly string[], after: readonly string[]): LineComparison {
  const beforeLines = before.map(readLine);
  const afterLines = after.map(readLine);
  const afterByLabel = groupBy(afterLines, (line) => line.label);
  const partners = new Map<ReadLine, ReadLine>();
  for (const [label, lines] of groupBy(beforeLines, (line) => line.label))
    pairWithinLabel(lines, afterByLabel.get(label) ?? [], partners);
  const comparison: LineComparison = { changed: [], onlyBefore: [], onlyAfter: [], unchanged: [] };
  for (const line of beforeLines) {
    const partner = partners.get(line);
    if (partner === undefined) comparison.onlyBefore.push(line);
    else if (partner.value === line.value) comparison.unchanged.push(line);
    else comparison.changed.push({ label: line.label, before: line, after: partner });
  }
  const paired = new Set(partners.values());
  comparison.onlyAfter = afterLines.filter((line) => !paired.has(line));
  return comparison;
}

/** Adds to `partners` the pairs for one label: equal values first, then the rest in order. */
function pairWithinLabel(
  before: readonly ReadLine[],
  after: readonly ReadLine[],
  partners: Map<ReadLine, ReadLine>,
): void {
  const sameValue = groupBy(after, (line) => line.value);
  const usedOfValue = new Map<string, number>();
  const taken = new Set<ReadLine>();
  const unpaired: ReadLine[] = [];
  for (const line of before) {
    const used = usedOfValue.get(line.value) ?? 0;
    const equal = sameValue.get(line.value)?.[used];
    if (equal === undefined) {
      unpaired.push(line);
      continue;
    }
    usedOfValue.set(line.value, used + 1);
    taken.add(equal);
    partners.set(line, equal);
  }
  const rest = after.filter((line) => !taken.has(line));
  unpaired.forEach((line, index) => {
    const partner = rest[index];
    if (partner !== undefined) partners.set(line, partner);
  });
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group === undefined) groups.set(key(item), [item]);
    else group.push(item);
  }
  return groups;
}
