import { isDeepStrictEqual } from "node:util";
import { cancel, lookup } from "@firewall/mock-server/contract";
import { McpError, type CallToolResult, type ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const tools = [lookup, cancel].map(({ name, definition }) => ({
  name,
  description: definition.description,
  annotations: definition.annotations,
  execution: { taskSupport: "forbidden" as const },
  inputSchema: z.toJSONSchema(z.object(definition.inputSchema), { target: "draft-7", io: "input" }),
}));

export function validateCatalog(result: ListToolsResult) {
  if (result.nextCursor !== undefined || result.tools.length !== tools.length ||
      !tools.every(expected => result.tools.some(tool => isDeepStrictEqual(tool, expected))))
    throw Error();
}

const order = z.enum(["ORD-101", "ORD-102"]);
const reason = z.string().max(500).refine(text => Buffer.from(text).toString() === text);
const read = z.strictObject({ ordineId: order });
const remove = read.extend({ motivo: reason.optional() });
const request = z.discriminatedUnion("name", [
  z.object({ name: z.literal(lookup.name), arguments: read }),
  z.object({ name: z.literal(cancel.name), arguments: remove }),
]);

export const catalog = {
  tools: tools.map(tool => ({
    ...tool,
    inputSchema: z.toJSONSchema(tool.name === lookup.name ? read : remove, { target: "draft-7" }),
  })),
};

export function parseCall(params: unknown) {
  return request.safeParse(params);
}

export function project(call: z.infer<typeof request>, result: CallToolResult) {
  const [item] = result.content;
  if (result.isError || result.content.length !== 1 || item.type !== "text" || result.structuredContent)
    throw Error();
  const id = call.arguments.ordineId;
  if (call.name === lookup.name) {
    const status = id === "ORD-101" ? "in preparazione" : "spedito";
    if (item.text === id + " • " + status || item.text === id + " • cancellato")
      return { content: [{ type: "text" as const, text: item.text }] };
  } else {
    const { motivo } = call.arguments;
    const text = id + " cancellato";
    if (item.text === text + (motivo ? " • " + motivo : ""))
      return { content: [{ type: "text" as const, text }] };
  }
  throw Error();
}

const errors = new Map([
  [-32001, "Rate limit exceeded."],
  [-32002, "Blocked by policy."],
  [-32003, "Approval expired."],
  [-32004, "Rejected by operator."],
]);

export function failure(error?: unknown) {
  const message = error instanceof McpError ? errors.get(error.code) : undefined;
  return { isError: true, content: [{ type: "text" as const,
    text: message ?? "Call not confirmed. Check the audit log. Do not retry automatically." }] };
}
