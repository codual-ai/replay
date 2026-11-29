/** The value `text` holds as JSON, or undefined when it isn't JSON; parse it with a schema after. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
