// src/lib/env.ts
import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  SMTP_URL: optionalString,
  RESEND_API_KEY: optionalString,
  RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  DETECTION_THRESHOLD: z.coerce.number().int().min(1).max(100).default(70),
  AI_REFERRALS: z.enum(["on", "off"]).default("on"),
  HUMAN_ANALYTICS: z.enum(["on", "off"]).default("on"),
  DATA_DIR: z.string().min(1).default("./data"),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return schema.parse(source);
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
