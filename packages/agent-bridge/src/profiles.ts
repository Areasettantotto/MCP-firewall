import { isDeepStrictEqual } from "node:util";
import { catalog, matchTime } from "@firewall/proxy/time-contract";
import type { CallToolRequest, CallToolResult, ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { filesystemProfile } from "./filesystem.js";
import * as mock from "./mock.js";

export type Profile = "mock" | "time" | "filesystem";
export function isProfile(value: unknown): value is Profile {
  return value === "mock" || value === "time" || value === "filesystem";
}

export function select(profile: Profile, extra: string[] = []) {
  if (profile === "filesystem") return filesystemProfile(extra);
  if (extra.length) throw Error();
  if (profile === "mock") return {
    catalog: mock.catalog,
    validate: mock.validateCatalog,
    prepare(params: CallToolRequest["params"]) {
      const parsed = mock.parseCall(params);
      if (!parsed.success) return;
      return {
        params: parsed.data,
        project: (result: CallToolResult) => mock.project(parsed.data, result),
      };
    },
  };
  if (profile !== "time") throw Error();
  return {
    catalog: { tools: catalog },
    validate(result: ListToolsResult) {
      if (result.nextCursor !== undefined || result.tools.length !== catalog.length ||
          !catalog.every(expected => result.tools.some(tool => isDeepStrictEqual(tool, expected))))
        throw Error();
    },
    prepare(params: CallToolRequest["params"]) {
      const match = matchTime(params.name, params.arguments);
      if (!match) return;
      const { tool, args } = match;
      return {
        params: { name: tool.name, arguments: args },
        project(result: CallToolResult) {
          if (result.isError || result.content.length !== 1 || result.content[0].type !== "text")
            throw Error();
          const data = tool.output.parse(result.structuredContent);
          if ("timezone" in args
            ? !("timezone" in data) || data.timezone !== args.timezone
            : !("source" in data) || data.source.timezone !== args.source_timezone ||
              data.target.timezone !== args.target_timezone) throw Error();
          const text = JSON.stringify(data);
          if (Buffer.byteLength(text) > 1024 || result.content[0].text !== text) throw Error();
          return { structuredContent: data, content: [{ type: "text" as const, text }] };
        },
      };
    },
  };
}
