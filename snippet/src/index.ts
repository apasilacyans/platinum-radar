// snippet/src/index.ts
// "__RADAR_CONFIG__" is replaced by GET /a.js with the server's settings.
import { detectAiSource } from "./ai-source";
import { createBehaviour } from "./behaviour";
import { startCollecting } from "./collect";
import { createEngagedTimer } from "./engaged";
import { createViewId, referrerHost, utmFields } from "./human";
import { agentHint, scoreStatic } from "./score";
import { safe } from "./safe";
import { createSession } from "./session";
import { collectFingerprint, collectStaticSignals } from "./signals";
import { createSender } from "./transport";
import type { Config } from "./types";

(() => {
  try {
    const w = window as Window & { __platinumRadar?: boolean };
    if (w.__platinumRadar) return;
    w.__platinumRadar = true;
    const key = (document.currentScript as HTMLScriptElement | null)?.dataset.site;
    if (!key) return;
    const config = JSON.parse("__RADAR_CONFIG__") as Config;

    collectStaticSignals(w)
      .then((signals) => {
        try {
          const behaviour = createBehaviour();
          const human = config.humanAnalytics
            ? (() => {
                const bytes = new Uint8Array(16);
                crypto.getRandomValues(bytes);
                let i = 0;
                const timer = createEngagedTimer(() => Date.now());
                if (document.visibilityState === "visible") timer.show();
                document.addEventListener(
                  "visibilitychange",
                  safe(() => {
                    if (document.visibilityState === "visible") timer.show();
                    else timer.hide();
                  }),
                );
                return {
                  viewId: createViewId(() => bytes[i++]),
                  path: location.pathname.slice(0, 2048),
                  referrerHost: referrerHost(document.referrer),
                  ...utmFields(location.href),
                  engagedSeconds: () => timer.seconds(),
                };
              })()
            : null;
          const session = createSession({
            config,
            key,
            staticScore: scoreStatic(signals),
            agentHint: agentHint(signals, navigator.userAgent),
            fingerprint: () => collectFingerprint(w),
            signals: { ...signals },
            aiSource: detectAiSource(document.referrer, location.href),
            landingPath: location.pathname,
            send: createSender(config.endpoint),
            setTimer: (fn, ms) => {
              setTimeout(safe(fn), ms);
            },
            human,
          });
          startCollecting(w, session, behaviour);
        } catch {}
      })
      .catch(() => {});
  } catch {}
})();
