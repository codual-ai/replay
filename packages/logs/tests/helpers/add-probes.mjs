// Adds a probe above each line given, as a separate Replay process would: node add-probes.mjs <folder> <file> <line>...
import { register } from "node:module";

register("./ts-resolve.mjs", import.meta.url);
const { addProbe } = await import("../../src/probes/probes.ts");
const { parseTag } = await import("../../src/tag.ts");
const [folder, file, ...lines] = process.argv.slice(2);
for (const line of lines) await addProbe(folder, { tag: parseTag("TASK-123"), file, line: Number(line) });
