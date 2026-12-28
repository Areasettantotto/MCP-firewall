import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
const server = new Server({ name: "time-fixture", version: "1" }, { capabilities: { tools: { listChanged: true } } });
const mode = process.argv[2];
server.setRequestHandler(ListToolsRequestSchema, () => ({
  tools: ["get_current_time", mode === "duplicate" ? "get_current_time" : "convert_time", "get_time_ago"]
    .map(name => ({ name, description: "private", inputSchema: { type: "object" } })),
}));
const instant = timezone => ({
  timezone, datetime: "2026-01-01T10:00:00+00:00", day_of_week: "Thursday", is_dst: false, extra: "private",
});
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params._meta?.private || process.env.MCP_API_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)
    throw new Error("private");
  if (mode === "change") await server.sendToolListChanged();
  if (mode === "slow") await new Promise(resolve => setTimeout(resolve, 2000));
  if (mode === "error") throw new Error("private");
  const args = params.arguments;
  return {
    content: [{ type: "text", text: "private" }],
    structuredContent: params.name === "get_current_time" ? instant(args.timezone) :
      { source: instant(args.source_timezone), target: instant(args.target_timezone) },
  };
});
await server.connect(new StdioServerTransport());
