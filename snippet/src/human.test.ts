// snippet/src/human.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createViewId, referrerHost, utmFields } from "./human";

test("the beacon fields stay anonymous", () => {
  assert.equal(referrerHost("https://chatGPT.com/path?q=secret"), "chatgpt.com");
  assert.equal(referrerHost(""), null);
  assert.deepEqual(utmFields("https://example.com/pricing?utm_source=chatgpt&utm_medium=ai&utm_campaign=dec&q=secret"), {
    utmSource: "chatgpt",
    utmMedium: "ai",
    utmCampaign: "dec",
  });
  assert.equal(createViewId(() => 0).length, 32);
  assert.match(createViewId(() => 0), /^[0-9a-f]{32}$/);
});
