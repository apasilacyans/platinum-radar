// src/lib/dashboard/retention.ts
// Deletes raw agent events older than the dashboard retention window.

export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - retentionDays));
}
