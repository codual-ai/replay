/** Variables that list libraries for the app to load, separated by colons. */
const LIBRARY_LISTS = new Set(["DYLD_INSERT_LIBRARIES"]);

/**
 * One environment to launch the app with, from several: each library list holds every library given, in order; any
 * other variable keeps the last value given.
 */
export function launchEnvironment(
  ...environments: readonly Readonly<Record<string, string>>[]
): Record<string, string> {
  const combined: Record<string, string> = {};
  for (const environment of environments) {
    for (const [name, value] of Object.entries(environment)) {
      combined[name] = LIBRARY_LISTS.has(name) ? [combined[name], value].filter(Boolean).join(":") : value;
    }
  }
  return combined;
}
