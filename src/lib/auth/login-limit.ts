// src/lib/auth/login-limit.ts
// Each login costs an argon2 verify on the shared libuv pool, so every attempt spends a token
// from the client IP's bucket (IPv6 grouped by /64). The email bucket is larger and only failed
// logins spend it, so locking an owner out takes failures from several IPs, not one.
import { rateLimitKey } from "@/lib/ingest/client-ip";
import { createRateLimiter } from "@/lib/ingest/rate-limit";

const ATTEMPTS_PER_IP_PER_MINUTE = 5;
const FAILURES_PER_EMAIL_PER_MINUTE = 20;

export function createLoginLimiter(now: () => number = Date.now) {
  const perMinute = (n: number) => ({ ratePerSec: n / 60, burst: n, maxKeys: 50_000, now });
  const byIp = createRateLimiter(perMinute(ATTEMPTS_PER_IP_PER_MINUTE));
  const byEmail = createRateLimiter(perMinute(FAILURES_PER_EMAIL_PER_MINUTE));
  return {
    allow(ip: string | null, email: string): boolean {
      const key = rateLimitKey(ip);
      if (key && !byIp.take(key)) return false;
      return byEmail.available(email);
    },
    failed(email: string): void {
      byEmail.take(email);
    },
  };
}
