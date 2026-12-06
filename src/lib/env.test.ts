// src/lib/env.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "./env";

const base = {
  DATABASE_URL: "postgres://radar:radar@localhost:5433/radar",
  APP_URL: "http://localhost:3000",
  AUTH_SECRET: "x".repeat(32),
};

test("applies the spec defaults", () => {
  const e = parseEnv(base);
  assert.equal(e.RETENTION_DAYS, 90);
  assert.equal(e.DETECTION_THRESHOLD, 70);
  assert.equal(e.AI_REFERRALS, "on");
  assert.equal(e.DATA_DIR, "./data");
  assert.equal(e.SMTP_URL, undefined);
  assert.equal(e.RESEND_API_KEY, undefined);
});

test("treats empty optional strings as unset", () => {
  const e = parseEnv({ ...base, SMTP_URL: "", RESEND_API_KEY: "" });
  assert.equal(e.SMTP_URL, undefined);
  assert.equal(e.RESEND_API_KEY, undefined);
});

test("coerces numeric settings", () => {
  assert.equal(parseEnv({ ...base, DETECTION_THRESHOLD: "55" }).DETECTION_THRESHOLD, 55);
});

test("rejects a short AUTH_SECRET", () => {
  assert.throws(() => parseEnv({ ...base, AUTH_SECRET: "short" }));
});

test("rejects an unknown AI_REFERRALS value", () => {
  assert.throws(() => parseEnv({ ...base, AI_REFERRALS: "yes" }));
});

test("rejects a missing APP_URL", () => {
  assert.throws(() => parseEnv({ ...base, APP_URL: undefined }));
});

test("human analytics defaults to on and rejects unknown values", () => {
  assert.equal(parseEnv(base).HUMAN_ANALYTICS, "on");
  assert.equal(parseEnv({ ...base, HUMAN_ANALYTICS: "off" }).HUMAN_ANALYTICS, "off");
  assert.throws(() => parseEnv({ ...base, HUMAN_ANALYTICS: "yes" }));
});
