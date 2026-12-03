// e2e/site-server.mjs
// A stand-in customer site on another origin. The tag is included twice on
// purpose: a double paste must still record one session.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

createServer((_req, res) => {
  let key = "pk_missing";
  try {
    key = JSON.parse(readFileSync("e2e/.state.json", "utf8")).publicKey;
  } catch {}
  const tag = `<script async src="http://localhost:3110/a.js" data-site="${key}"></script>`;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html><head><title>Radar test shop</title></head><body style="height:4000px">` +
      `<h1>Test shop</h1><a id="pricing" href="#pricing-section">Pricing</a><p>Opening hours are 9 to 5.</p>` +
      `<input id="email" name="email"><div id="note" contenteditable="true" style="min-height:20px"></div>` +
      `${tag}${tag}</body></html>`,
  );
}).listen(4100);
