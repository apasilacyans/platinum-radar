// snippet/src/transport.ts
// text/plain keeps the request "simple", so browsers skip the CORS preflight.
export function createSender(endpoint: string): (body: string) => void {
  return (body) => {
    try {
      if (navigator.sendBeacon?.(endpoint, new Blob([body], { type: "text/plain" }))) return;
      void fetch(endpoint, { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => {});
    } catch {}
  };
}
