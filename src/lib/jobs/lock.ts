// src/lib/jobs/lock.ts
import type { Pool, PoolClient } from "pg";

export const SALT_LOCK = 7_274_005;
export const IP_LIST_LOCK = 7_274_006;
export const SITE_FILES_LOCK = 7_274_007;
export const ASN_LOCK = 7_274_008;
export const EMAIL_LOCK = 7_274_009;

// One try. A busy lock means the other app instance is already inside this job.
// A failed unlock destroys the pooled client so the session lock cannot leak.
export async function withJobLock(
  pool: Pool,
  key: number,
  body: (client: PoolClient) => Promise<void>,
): Promise<"done" | "busy"> {
  const client = await pool.connect();
  let held = false;
  try {
    const locked = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [key]);
    if (!locked.rows[0].locked) return "busy";
    held = true;
    await body(client);
    return "done";
  } finally {
    let destroy: unknown;
    if (held) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [key]);
      } catch (err) {
        destroy = err;
      }
    }
    if (destroy !== undefined) client.release(destroy instanceof Error ? destroy : true);
    else client.release();
  }
}
