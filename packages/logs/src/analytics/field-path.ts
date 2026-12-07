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

function withoutPath(object: Record<string, unknown>, [key, ...more]: string[]): Record<string, unknown> {
  if (key === undefined || !Object.hasOwn(object, key)) return object;
  const { [key]: inner, ...rest } = object;
  if (more.length === 0) return rest;
  if (!isObject(inner)) return object;
  const left = withoutPath(inner, more);
  return Object.keys(left).length === 0 ? rest : { ...rest, [key]: left };
}
