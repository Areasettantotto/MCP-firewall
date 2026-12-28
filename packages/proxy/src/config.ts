import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";

if (process.env.NODE_ENV !== "test")
  config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const optional = z.preprocess((value) => value || undefined, z.string().trim().min(1).optional());
const env = z
  .object({
    MCP_DOWNSTREAM: z.enum(["mock", "time", "filesystem"]).default("mock"),
    MCP_DOWNSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DASHBOARD_ORIGIN: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),
    MCP_API_KEY: optional,
    MCP_APPROVAL_KEY: optional,
    SUPABASE_SERVICE_ROLE_KEY: optional,
    SUPABASE_URL: optional,
    NEXT_PUBLIC_SUPABASE_URL: optional,
    TELEGRAM_BOT_TOKEN: optional,
    TELEGRAM_CHAT_ID: optional,
    TELEGRAM_DAILY_SUMMARY_HOUR: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.coerce.number().int().min(0).max(23).default(20),
    ),
  })
  .parse(process.env);

if (!!env.TELEGRAM_BOT_TOKEN !== !!env.TELEGRAM_CHAT_ID)
  throw new Error("Configurazione Telegram incompleta");

export const downstreamTimeout = env.MCP_DOWNSTREAM_TIMEOUT_MS;
export const downstreamId = env.MCP_DOWNSTREAM;
export const port = env.PORT;
export const telegram =
  env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID
    ? {
        token: env.TELEGRAM_BOT_TOKEN,
        chatId: z
          .string()
          .regex(/^[1-9]\d*$/, "TELEGRAM_CHAT_ID richiede una chat privata")
          .parse(env.TELEGRAM_CHAT_ID),
        hour: env.TELEGRAM_DAILY_SUMMARY_HOUR,
      }
    : null;
export const origin = new URL(env.DASHBOARD_ORIGIN).origin;
export const key = env.MCP_API_KEY;
export const approvalKey = env.MCP_APPROVAL_KEY;
export function bindHost(
  production: boolean,
  client: string | undefined,
  admin: string | undefined,
  requiresAuthentication: boolean,
  dashboard: string,
) {
  if (!!client !== !!admin || (client && client === admin))
    throw new Error("Configurare MCP_API_KEY e MCP_APPROVAL_KEY con valori distinti");
  if (!client) {
    if (production || requiresAuthentication)
      throw new Error("MCP_API_KEY e MCP_APPROVAL_KEY obbligatorie");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(dashboard).hostname))
      throw new Error("La demo richiede una dashboard locale");
    console.warn("ATTENZIONE: demo locale senza autenticazione MCP e amministrativa");
  }
  return production ? "0.0.0.0" : "127.0.0.1";
}

export const host = bindHost(
  process.env.NODE_ENV === "production",
  key,
  approvalKey,
  downstreamId !== "mock" || !!env.SUPABASE_SERVICE_ROLE_KEY || telegram !== null,
  origin,
);
const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
const secret = env.SUPABASE_SERVICE_ROLE_KEY;
if (!!url !== !!secret) throw new Error("Configurazione Supabase incompleta");
export const db =
  url && secret
    ? createClient(z.url({ protocol: /^https?$/ }).parse(url), secret, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: {
          fetch: (input, init) =>
            fetch(input, {
              ...init,
              cache: "no-store",
              signal: AbortSignal.any([
                AbortSignal.timeout(5000),
                ...(init?.signal ? [init.signal] : []),
              ]),
            }),
        },
      })
    : null;
