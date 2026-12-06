// snippet/src/session.ts
// Privacy rule: agent events stay in the buffer until the score reaches the
// threshold. With humanAnalytics on, one anonymous pageview may leave first.
// A visitor still below the threshold after WATCH_MS is human: the buffer is
// dropped and at most one ai_referral is sent. A human leave is sent from end()
// (pagehide); an agent leave goes out as soon as the threshold is crossed.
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
  human: {
    viewId: string;
    path: string;
    referrerHost: string | null;
    utmSource: string | null;
    utmMedium: string | null;
    utmCampaign: string | null;
    engagedSeconds: () => number;
  } | null;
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
  let pageviewSent = false;
  let leaveSent = false;

  const score = () => Math.min(100, o.staticScore + behaviourScore);

  const sendLeave = (verdict: "human" | "agent") => {
    if (!pageviewSent || leaveSent || !o.human) return;
    leaveSent = true;
    o.send(
      JSON.stringify({
        kind: "human_leave",
        key: o.key,
        viewId: o.human.viewId,
        engagedSeconds: o.human.engagedSeconds(),
        verdict,
      }),
    );
  };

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

  if (o.config.humanAnalytics && o.human && state !== "agent") {
    pageviewSent = true;
    o.send(
      JSON.stringify({
        kind: "human_pageview",
        key: o.key,
        viewId: o.human.viewId,
        path: o.human.path,
        referrerHost: o.human.referrerHost,
        utmSource: o.human.utmSource,
        utmMedium: o.human.utmMedium,
        utmCampaign: o.human.utmCampaign,
      }),
    );
  }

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
        sendLeave("agent");
        flush();
      }
    },
    flush,
    end() {
      if (state === "watching") becomeHuman();
      if (state === "human") sendLeave("human");
      else flush();
    },
    state: () => state,
  };
}
