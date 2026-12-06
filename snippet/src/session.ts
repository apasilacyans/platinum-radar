// snippet/src/session.ts
// Privacy rule: nothing leaves the browser until the score reaches the
// threshold. A visitor still below it after WATCH_MS is human: the buffer is
// dropped, and at most one anonymous ai_referral count is sent.
import type { AiSource, Config, RadarEvent } from "./types";

export const WATCH_MS = 20_000;
const BUFFER_CAP = 200;
const BATCH_SIZE = 50;

export type SessionOptions = {
  config: Config;
  key: string;
  staticScore: number;
  agentHint: string | null;
  fingerprint: () => Record<string, unknown>;
  signals: Record<string, unknown>;
  aiSource: AiSource | null;
  landingPath: string;
  send: (body: string) => void;
  setTimer: (fn: () => void, ms: number) => void;
};

export type Session = {
  push(e: RadarEvent): void;
  updateBehaviour(points: number, signals: Record<string, unknown>): void;
  flush(): void;
  end(): void;
  state(): "watching" | "agent" | "human";
};

export function createSession(o: SessionOptions): Session {
  let state: "watching" | "agent" | "human" = o.staticScore >= o.config.threshold ? "agent" : "watching";
  let behaviourScore = 0;
  let behaviourSignals: Record<string, unknown> = {};
  let buffer: RadarEvent[] = [];
  let metaSent = false;
  let referralSent = false;

  const score = () => Math.min(100, o.staticScore + behaviourScore);

  const becomeHuman = () => {
    if (state !== "watching") return;
    state = "human";
    buffer = [];
    if (o.config.aiReferrals && o.aiSource && !referralSent) {
      referralSent = true;
      o.send(JSON.stringify({ kind: "ai_referral", key: o.key, source: o.aiSource, path: o.landingPath }));
    }
  };

  const flush = () => {
    if (state !== "agent") return;
    while (buffer.length > 0) {
      const events = buffer.splice(0, BATCH_SIZE);
      const meta = metaSent ? {} : { fingerprint: o.fingerprint(), signals: { ...o.signals, ...behaviourSignals } };
      metaSent = true;
      o.send(JSON.stringify({ kind: "snippet", key: o.key, score: score(), agentHint: o.agentHint, events, ...meta }));
    }
  };

  if (state === "watching") o.setTimer(becomeHuman, WATCH_MS);

  return {
    push(e) {
      if (state !== "human" && buffer.length < BUFFER_CAP) buffer.push(e);
    },
    updateBehaviour(points, signals) {
      behaviourScore = points;
      behaviourSignals = signals;
      if (state === "watching" && score() >= o.config.threshold) {
        state = "agent";
        flush();
      }
    },
    flush,
    end() {
      if (state === "watching") becomeHuman();
      else flush();
    },
    state: () => state,
  };
}
