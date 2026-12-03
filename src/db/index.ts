// src/db/index.ts
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as tables from "./schema";
import { agentEvents } from "./events";

const fullSchema = { ...tables, agentEvents };
export type Db = NodePgDatabase<typeof fullSchema>;

export function createDb(url: string): { db: Db; pool: Pool } {
  const pool = new Pool({ connectionString: url, max: 10 });
  return { db: drizzle(pool, { schema: fullSchema }), pool };
}

let shared: { db: Db; pool: Pool } | undefined;
const getShared = () => (shared ??= createDb(env().DATABASE_URL));

export const db = (): Db => getShared().db;
export const pool = (): Pool => getShared().pool;
