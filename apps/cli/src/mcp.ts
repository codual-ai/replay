import { DEBUG_LOOP, registerTools } from "@codual/replay";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveAppFolder } from "./app-folder.js";
import { readPositionals } from "./positionals.js";

const SERVER_INFO = { name: "replay", version: "0.0.0" };

/**
 * `replay mcp [folder]`: serves Replay's tools for the app in the folder over stdio. When the agent hangs up, the server
 * closes, which stops any capture still running; a stop signal ends the process, and its tools stop with it.
 */
export async function mcp(args: readonly string[]): Promise<void> {
  const [folderText, ...extra] = readPositionals(args);
  if (extra.length > 0) throw new Error(`Unknown arguments: ${extra.join(" ")}.`);
  const folder = await resolveAppFolder(folderText);
  const server = new McpServer(SERVER_INFO, { instructions: DEBUG_LOOP });
  registerTools(server, folder);
  await server.connect(new StdioServerTransport());
  process.stdin.once("end", () => void server.close());
}
