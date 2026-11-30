import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerTools } from "../../src/tools.js";

/** A client talking to Replay's tools for `folder`, as an agent would. */
export async function connect(folder: string): Promise<Client> {
  const server = new McpServer({ name: "replay", version: "0.0.0" });
  registerTools(server, folder);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

/** Calls a tool and returns its text reply, and whether it is an error. */
export async function callText(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = Array.isArray(result.content) ? result.content : [];
  return { text: first?.type === "text" ? String(first.text) : "", isError: result.isError === true };
}
