// src/lib/ingest/schema.ts
import { z } from "zod";

export const MAX_BODY_BYTES = 64 * 1024;

export const AI_SOURCES = ["chatgpt", "perplexity", "claude", "gemini", "copilot"] as const;
export type AiSource = (typeof AI_SOURCES)[number];

export const EVENT_TYPES = [
  "pageview",
  "scroll",
  "click",
  "pointer",
  "keys",
  "form",
  "select",
  "copy",
  "visibility",
  "focus",
  "leave",
] as const;

// Either key shape parses, so a secret key pasted into a snippet is refused as 401, not 400.
const publicKey = z.string().regex(/^(pk|sk)_[A-Za-z0-9_-]{16,64}$/);
const path = z.string().min(1).max(2048);
const t = z.number().finite();
const data = z.record(z.string(), z.unknown());

export const snippetBatchSchema = z.object({
  kind: z.literal("snippet"),
  key: publicKey,
  score: z.number().min(0).max(100),
  agentHint: z.string().max(40).nullable(),
  fingerprint: data.optional(),
  signals: data.optional(),
  events: z
    .array(z.object({ type: z.enum(EVENT_TYPES), t, path, data: data.default({}) }))
    .min(1)
    .max(50),
});

export const aiReferralSchema = z.object({
  kind: z.literal("ai_referral"),
  key: publicKey,
  source: z.enum(AI_SOURCES),
  path,
});

export const serverBatchSchema = z.object({
  kind: z.literal("server"),
  source: z.enum(["worker", "wordpress"]),
  hits: z
    .array(
      z.object({
        t,
        method: z.string().min(1).max(16),
        path,
        ip: z.string().max(64),
        headers: z.record(z.string(), z.string().max(4096)),
        status: z.number().int().min(100).max(599),
        bytes: z.number().int().min(0).nullable(),
        ttfbMs: z.number().min(0).nullable(),
        cf: data.nullable(),
      }),
    )
    .min(1)
    .max(50),
});

const viewId = z.string().regex(/^[0-9a-f]{32}$/);
const host = z.string().max(253).nullable();
const utm = z.string().max(200).nullable();

export const humanPageviewSchema = z.object({
  kind: z.literal("human_pageview"),
  key: publicKey,
  viewId,
  path,
  referrerHost: host,
  utmSource: utm,
  utmMedium: utm,
  utmCampaign: utm,
});

export const humanLeaveSchema = z.object({
  kind: z.literal("human_leave"),
  key: publicKey,
  viewId,
  engagedSeconds: z.number().int().min(0).max(1800),
  verdict: z.enum(["human", "agent"]),
});

export const collectBodySchema = z.discriminatedUnion("kind", [
  snippetBatchSchema,
  aiReferralSchema,
  serverBatchSchema,
  humanPageviewSchema,
  humanLeaveSchema,
]);

export type CollectBody = z.infer<typeof collectBodySchema>;
export type SnippetBatch = z.infer<typeof snippetBatchSchema>;
export type AiReferral = z.infer<typeof aiReferralSchema>;
export type ServerBatch = z.infer<typeof serverBatchSchema>;
export type HumanPageview = z.infer<typeof humanPageviewSchema>;
export type HumanLeave = z.infer<typeof humanLeaveSchema>;
