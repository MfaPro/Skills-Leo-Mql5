import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./tools/index.js";

async function main() {
  const server = new McpServer({ name: "metaeditor5-mcp", version: "0.1.0" });
  registerTools(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // stdout is the MCP transport channel - all diagnostics go to stderr.
  console.error("metaeditor5-mcp server running on stdio");
}

main().catch((err) => {
  console.error("metaeditor5-mcp failed to start:", err);
  process.exit(1);
});
