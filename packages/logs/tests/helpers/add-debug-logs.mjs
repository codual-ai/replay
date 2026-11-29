// Adds a debug log above each line given, as a separate Replay process would: node add-debug-logs.mjs <folder> <file> <line>...
import { register } from "node:module";

register("./ts-resolve.mjs", import.meta.url);
const { addDebugLog } = await import("../../src/debug-logs/debug-logs.ts");
const { parseTag } = await import("../../src/tag.ts");
const [folder, file, ...lines] = process.argv.slice(2);
for (const line of lines) await addDebugLog(folder, { tag: parseTag("TASK-123"), file, line: Number(line) });
