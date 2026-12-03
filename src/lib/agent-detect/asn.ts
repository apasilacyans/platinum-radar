// src/lib/agent-detect/asn.ts
// Data: iptoasn.com ip2asn-combined (public domain). Columns:
// range_start, range_end, AS_number, country_code, AS_description. AS 0 = not routed.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip as gunzipCallback } from "node:zlib";
import ipaddr from "ipaddr.js";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";
import { parseIp } from "./ip";

export type AsnInfo = { asn: number; org: string; country: string | null };
export type AsnLookup = (ip: string) => AsnInfo | null;

export const NO_ASN: AsnLookup = () => null;

const ASN_URL = "https://iptoasn.com/data/ip2asn-combined.tsv.gz";
const ASN_FILE = "ip2asn-combined.tsv.gz";
const MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;

const v4ToNum = (s: string) => {
  const [a, b, c, d] = ipaddr.IPv4.parse(s).octets;
  return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
};
// BigInt() instead of `16n`/`0n` literals: tsconfig targets ES2017.
const SIXTEEN = BigInt(16);
const ZERO = BigInt(0);
const v6ToBig = (s: string) => ipaddr.IPv6.parse(s).parts.reduce((acc, part) => (acc << SIXTEEN) + BigInt(part), ZERO);

function lastAtOrBelow<T extends number | bigint>(starts: T[], x: T): number {
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= x) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export function parseAsnTsv(text: string): AsnLookup {
  return buildAsnIndex(text).lookup;
}

function buildAsnIndex(text: string): { lookup: AsnLookup; rows: number } {
  const infos: AsnInfo[] = [];
  const infoIndex = new Map<string, number>();
  const v4: [number, number, number][] = [];
  const v6: [bigint, bigint, number][] = [];

  for (const line of text.split("\n")) {
    const [start, end, asnStr, country, org] = line.split("\t");
    const asn = Number(asnStr);
    if (!start || !end || !asn) continue;
    const key = `${asn}|${country}|${org}`;
    let idx = infoIndex.get(key);
    if (idx === undefined) {
      idx = infos.length;
      infos.push({ asn, org: (org ?? "").trim(), country: country && country !== "None" ? country : null });
      infoIndex.set(key, idx);
    }
    try {
      if (start.includes(":")) v6.push([v6ToBig(start), v6ToBig(end), idx]);
      else v4.push([v4ToNum(start), v4ToNum(end), idx]);
    } catch {
      continue;
    }
  }
  v4.sort((a, b) => a[0] - b[0]);
  v6.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const v4Starts = v4.map((r) => r[0]);
  const v6Starts = v6.map((r) => r[0]);

  const lookup: AsnLookup = (ip) => {
    const p = parseIp(ip);
    if (!p) return null;
    if (p.kind() === "ipv4") {
      const x = v4ToNum(p.toString());
      const i = lastAtOrBelow(v4Starts, x);
      return i >= 0 && x <= v4[i][1] ? infos[v4[i][2]] : null;
    }
    const x = v6ToBig(p.toString());
    const i = lastAtOrBelow(v6Starts, x);
    return i >= 0 && x <= v6[i][1] ? infos[v6[i][2]] : null;
  };
  return { lookup, rows: v4.length + v6.length };
}

// Throws on anything that is not a gzip of at least one routed row, so a bad
// download or a corrupt cache file is never mistaken for real data.
// Decompression runs on the libuv pool so the event loop keeps serving while it runs;
// parsing stays synchronous.
const gunzip = promisify(gunzipCallback);

async function parseAsnGzip(buf: Buffer): Promise<AsnLookup> {
  const { lookup, rows } = buildAsnIndex((await gunzip(buf)).toString("utf8"));
  if (rows === 0) throw new Error("ASN dataset has no usable rows");
  return lookup;
}

async function readCachedLookup(file: string): Promise<AsnLookup | null> {
  try {
    return await parseAsnGzip(await readFile(file));
  } catch {
    return null;
  }
}

export async function loadAsnLookup(
  dataDir: string,
  opts: { fetchImpl?: FetchLike; now?: Date } = {},
): Promise<AsnLookup> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = (opts.now ?? new Date()).getTime();
  // Without the comment, Turbopack traces every local ASN cache into the standalone output.
  const file = path.join(/* turbopackIgnore: true */ dataDir, ASN_FILE);
  const info = await stat(file).catch(() => null);

  // A fresh cache that fails to read or parse counts as absent, so we download.
  if (info && now - info.mtimeMs <= MAX_AGE_MS) {
    const cached = await readCachedLookup(file);
    if (cached) return cached;
  }

  try {
    const res = await fetchImpl(ASN_URL, {
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": RADAR_USER_AGENT },
    });
    if (!res.ok) throw new Error(`ASN download returned ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const lookup = await parseAsnGzip(buf);
    await mkdir(dataDir, { recursive: true });
    // Unique per writer, so concurrent loads (two processes, or two bundles) never share a temp file.
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, buf);
      await rename(tmp, file);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    return lookup;
  } catch (err) {
    console.warn("ASN dataset download failed; using the cached copy if there is one", err);
  }

  return (await readCachedLookup(file)) ?? NO_ASN;
}
