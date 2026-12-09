// src/lib/agent-detect/runtime.ts
import type { Db } from "@/db";
import { loadAsnLookup, NO_ASN, type AsnLookup } from "./asn";
import { loadRangeIndex } from "./ip-lists";
import { buildRangeIndex, type RangeIndex } from "./ranges";

// Next bundles instrumentation and each route separately, each with its own copy of this
// module, so the loader state lives on globalThis: the startup load is the one routes use.
type AsnState = { lookup: AsnLookup; loading: Promise<void> | null };
const shared = globalThis as typeof globalThis & { __radarAsn?: AsnState };
const asnState = (): AsnState => (shared.__radarAsn ??= { lookup: NO_ASN, loading: null });

export function currentAsnLookup(): AsnLookup {
  return asnState().lookup;
}

export function startAsnLoad(dataDir: string): Promise<void> {
  const state = asnState();
  state.loading ??= loadAsn(dataDir, new Date());
  return state.loading;
}

// The weekly job forces a download. Passing a clock nine days ahead makes the
// on-disk cache look older than its eight-day limit. Boot still uses the cache.
export function reloadAsn(dataDir: string): Promise<void> {
  const state = asnState();
  state.loading = loadAsn(dataDir, new Date(Date.now() + 9 * 24 * 60 * 60 * 1000));
  return state.loading;
}

function loadAsn(dataDir: string, now: Date): Promise<void> {
  const state = asnState();
  return loadAsnLookup(dataDir, { now })
    .then((lookup) => {
      state.lookup = lookup;
    })
    .catch((err) => {
      console.error("ASN dataset could not be loaded", err);
    });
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
