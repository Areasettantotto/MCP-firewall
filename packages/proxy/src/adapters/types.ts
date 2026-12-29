import type {
  CallToolRequest, CallToolResult, ListToolsRequest, ListToolsResult,
} from "@modelcontextprotocol/sdk/types.js";

export type AdapterHealth = {
  status: "connecting" | "ready" | "unavailable";
  toolCount: number;
};

export type PreparedCall = {
  approval: Record<string, unknown>;
  signal: AbortSignal;
  dispatch: () => Promise<CallToolResult>;
};

export interface DownstreamAdapter {
  readonly id: string;
  connect(): Promise<void>;
  listTools(params?: ListToolsRequest["params"]): Promise<ListToolsResult>;
  validate?(params: CallToolRequest["params"]): void;
  prepare?(params: CallToolRequest["params"], signal: AbortSignal, action: "ask" | "allow"): PreparedCall;
  callTool(params: CallToolRequest["params"], signal: AbortSignal): Promise<CallToolResult>;
  publication?(): { collection: string; revision: string; count: number };
  health(): AdapterHealth;
  close(): Promise<void>;
}
