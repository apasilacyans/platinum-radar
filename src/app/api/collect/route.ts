// src/app/api/collect/route.ts
import { ingestDeps } from "@/lib/ingest/deps";
import { handleCollect, handleCollectOptions } from "@/lib/ingest/handler";

export async function POST(req: Request) {
  try {
    return await handleCollect(req, ingestDeps());
  } catch (err) {
    console.error("collect failed", err);
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export function OPTIONS(req: Request) {
  return handleCollectOptions(req);
}
