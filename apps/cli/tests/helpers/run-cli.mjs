// Runs the replay command from its TypeScript sources, as a user would: node run-cli.mjs <arguments>...
import { register } from "node:module";

register("../../../../packages/logs/tests/helpers/ts-resolve.mjs", import.meta.url);
await import("../../src/cli.ts");
