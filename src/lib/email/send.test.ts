// src/lib/email/send.test.ts
import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { deliverMail, sendSmtp } from "./send";

test("no transport skips the send", async () => {
  assert.equal(
    await deliverMail({ to: ["a@example.com"], subject: "hi", text: "body" }, { from: "Radar <radar@example.com>" }),
    "skipped",
  );
});

test("Resend is preferred and receives the letter", async () => {
  let body = "";
  let auth = "";
  const fetchImpl: typeof fetch = async (_url, init) => {
    auth = String((init?.headers as Record<string, string>).Authorization);
    body = String(init?.body);
    return new Response("{}", { status: 200 });
  };
  const result = await deliverMail(
    { to: ["a@example.com"], subject: "hi", text: "body" },
    { from: "Radar <radar@example.com>", resendKey: "re_test", smtpUrl: "smtp://unused", fetchImpl },
  );
  assert.equal(result, "sent");
  assert.equal(auth, "Bearer re_test");
  assert.equal(JSON.parse(body).subject, "hi");
});

test("a newline in the subject is refused", async () => {
  await assert.rejects(
    deliverMail(
      { to: ["a@example.com"], subject: "hi\r\nBcc: evil@example.com", text: "body" },
      { from: "Radar <radar@example.com>", resendKey: "re_test", fetchImpl: async () => new Response("{}", { status: 200 }) },
    ),
    /newline/,
  );
});

test("SMTP AUTH LOGIN delivers the body", async () => {
  const seen: string[] = [];
  let readingBody = false;
  const server = net.createServer((socket) => {
    let pending = "";
    socket.write("220 ready\r\n");
    socket.on("data", (chunk) => {
      pending += chunk.toString("utf8");
      let split = pending.indexOf("\r\n");
      while (split !== -1) {
        const line = pending.slice(0, split);
        pending = pending.slice(split + 2);
        seen.push(line);
        if (readingBody) {
          if (line === ".") {
            readingBody = false;
            socket.write("250 queued\r\n");
          }
        } else if (line.startsWith("EHLO")) socket.write("250 hello\r\n");
        else if (line.startsWith("AUTH")) socket.write("334 go\r\n");
        else if (line === Buffer.from("radar").toString("base64")) socket.write("334 pass\r\n");
        else if (line === Buffer.from("secret").toString("base64")) socket.write("235 ok\r\n");
        else if (line.startsWith("MAIL") || line.startsWith("RCPT")) socket.write("250 ok\r\n");
        else if (line === "DATA") {
          readingBody = true;
          socket.write("354 go\r\n");
        }
        split = pending.indexOf("\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  try {
    await sendSmtp(`smtp://radar:secret@127.0.0.1:${address.port}`, {
      from: "Radar <radar@example.com>",
      to: ["a@example.com"],
      subject: "hi",
      text: "body",
    });
  } finally {
    server.close();
  }
  assert.ok(seen.some((line) => line.startsWith("MAIL FROM:<radar@example.com>")));
  assert.ok(seen.includes("Subject: hi"));
});
