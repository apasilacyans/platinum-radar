// src/lib/agent-detect/runtime.ts
import type { Db } from "@/db";
import { loadAsnLookup, NO_ASN, type AsnLookup } from "./asn";
import { loadRangeIndex } from "./ip-lists";
import { buildRangeIndex, type RangeIndex } from "./ranges";

let asnLookup: AsnLookup = NO_ASN;
let asnLoading: Promise<void> | null = null;

export function currentAsnLookup(): AsnLookup {
  return asnLookup;
}

export function startAsnLoad(dataDir: string): Promise<void> {
  asnLoading ??= loadAsnLookup(dataDir)
    .then((lookup) => {
      asnLookup = lookup;
    })
    .catch((err) => {
      console.error("ASN dataset could not be loaded", err);
    });
  return asnLoading;
}

export function rangeIndexCache(db: Db, ttlMs = 10 * 60_000): () => Promise<RangeIndex> {
  let at = 0;
  let value: Promise<RangeIndex> | null = null;
  return () => {
    const n = Date.now();
    if (!value || n - at > ttlMs) {
      at = n;
      value = loadRangeIndex(db).catch((err) => {
        console.error("IP ranges could not be loaded", err);
        return buildRangeIndex([]);
      });
    }
    return value;
  };
}
