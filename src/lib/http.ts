// src/lib/http.ts
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const RADAR_USER_AGENT = "PlatinumRadar/1.0";
