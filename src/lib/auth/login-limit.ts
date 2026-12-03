// src/lib/auth/login-limit.ts
// Each login costs an argon2 verify on the shared libuv pool, so attempts are capped per client
// IP and per email. The IP is checked first so a blocked IP cannot spend an owner's attempts.
import { createRateLimiter } from "@/lib/ingest/rate-limit";

const ATTEMPTS_PER_MINUTE = 5;

export function createLoginLimiter(now: () => number = Date.now) {
  const opts = { ratePerSec: ATTEMPTS_PER_MINUTE / 60, burst: ATTEMPTS_PER_MINUTE, maxKeys: 50_000, now };
  const byIp = createRateLimiter(opts);
  const byEmail = createRateLimiter(opts);
  return {
    allow(ip: string | null, email: string): boolean {
      if (ip && !byIp.take(ip)) return false;
      return byEmail.take(email);
    },
  };
}
