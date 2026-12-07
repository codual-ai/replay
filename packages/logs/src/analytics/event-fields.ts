import { isObject, valueAt, withoutPaths } from "./field-path.js";

/** Where in an event object its name and properties are. */
export interface EventFields {
  name: string | readonly string[];
  properties?: string | undefined;
}

export const namePaths = ({ name }: EventFields) => (typeof name === "string" ? [name] : name);

/**
 * The event's name and properties, which are undefined when its `properties` path holds no object; undefined when
 * it isn't an object or has no name.
 */
export function eventOf(
  item: unknown,
  kind: EventFields,
): { name: string; properties: Record<string, unknown> | undefined } | undefined {
  if (!isObject(item)) return undefined;
  const paths = namePaths(kind);
  const parts = paths
    .map((path) => valueAt(item, path))
    .flatMap((value) => (isNamePart(value) ? [String(value)] : []));
  if (parts.length === 0) return undefined;
  const properties =
    kind.properties === undefined ? withoutPaths(item, paths) : valueAt(item, kind.properties);
  return { name: parts.join(":"), properties: isObject(properties) ? properties : undefined };
}

const isNamePart = (value: unknown) =>
  (typeof value === "string" && value !== "") || typeof value === "number";
