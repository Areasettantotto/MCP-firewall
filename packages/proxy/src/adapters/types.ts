import type {
  CallToolRequest, CallToolResult, ListToolsRequest, ListToolsResult,
} from "@modelcontextprotocol/sdk/types.js";

export type AdapterHealth = {
  status: "connecting" | "ready" | "unavailable";
  toolCount: number;
};

export interface DownstreamAdapter {
  readonly id: string;
  connect(): Promise<void>;
  listTools(params?: ListToolsRequest["params"]): Promise<ListToolsResult>;
  validate?(params: CallToolRequest["params"]): void;
  callTool(params: CallToolRequest["params"], signal: AbortSignal): Promise<CallToolResult>;
  health(): AdapterHealth;
  close(): Promise<void>;
}
