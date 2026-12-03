// src/lib/sites/keys.ts
import { createHash, randomBytes } from "node:crypto";

export function generateKeys(): { publicKey: string; secretKey: string } {
  return {
    publicKey: `pk_${randomBytes(18).toString("base64url")}`,
    secretKey: `sk_${randomBytes(32).toString("base64url")}`,
  };
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}
