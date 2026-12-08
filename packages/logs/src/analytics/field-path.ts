export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value at a path such as `meta.stream`, or undefined when a field on the way is missing. */
export function valueAt(value: unknown, path: string): unknown {
  let at = value;
  for (const key of path.split(".")) {
    if (!isObject(at) || !Object.hasOwn(at, key)) return undefined;
    at = at[key];
  }
  return at;
}

/** The object without the fields at these paths; an object left empty by that goes too. */
export const withoutPaths = (object: Record<string, unknown>, paths: readonly string[]) =>
  paths.reduce((rest, path) => withoutPath(rest, path.split(".")), object);

function withoutPath(
  object: Record<string, unknown>,
  [key, ...deeperKeys]: string[],
): Record<string, unknown> {
  if (key === undefined || !Object.hasOwn(object, key)) return object;
  const { [key]: child, ...otherFields } = object;
  if (deeperKeys.length === 0) return otherFields;
  if (!isObject(child)) return object;
  const childLeft = withoutPath(child, deeperKeys);
  return Object.keys(childLeft).length === 0 ? otherFields : { ...otherFields, [key]: childLeft };
}
