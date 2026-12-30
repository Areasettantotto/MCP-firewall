import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const zone = z.string().max(80).regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/)
  .refine((value) => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
    catch { return false; }
  });
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const instant = z.object({
  timezone: zone, datetime: z.iso.datetime({ offset: true }),
  day_of_week: z.enum(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]),
  is_dst: z.boolean(),
});
export const tools = [
  {
    name: "time__get_current_time", remote: "get_current_time",
    description: "Get the current time in an IANA time zone.",
    input: z.strictObject({ timezone: zone }), output: instant,
  },
  {
    name: "time__convert_time", remote: "convert_time",
    description: "Convert HH:MM between two IANA time zones.",
    input: z.strictObject({ source_timezone: zone, target_timezone: zone, time: clock }),
    output: z.object({ source: instant, target: instant }),
  },
];
export const catalog: Tool[] = tools.map(({ name, description, input }) => ({
  name, description, inputSchema: z.toJSONSchema(input, { target: "draft-7" }) as Tool["inputSchema"],
}));

export function matchTime(name: string, args: unknown) {
  const tool = tools.find(entry => entry.name === name);
  if (!tool) return;
  const parsed = tool.input.safeParse(args);
  if (parsed.success) return { tool, args: parsed.data };
}
