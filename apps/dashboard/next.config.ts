import type { NextConfig } from "next";
import { loadEnvFile } from "node:process";
import { existsSync } from "node:fs";
import path from "node:path";

const file = path.resolve(__dirname, "../../.env");
if (existsSync(file)) loadEnvFile(file);

const config: NextConfig = {
  devIndicators: false,
  env: {
    NEXT_PUBLIC_PROXY_URL: process.env.NEXT_PUBLIC_PROXY_URL || "http://127.0.0.1:3001",
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      "",
  },
};
export default config;
