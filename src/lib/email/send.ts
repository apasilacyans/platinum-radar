// src/lib/email/send.ts
import net from "node:net";
import tls from "node:tls";
import type { Mail } from "./weekly";

export function fromAddress(appUrl: string): string {
  const host = new URL(appUrl).hostname;
  return `Radar <radar@${host}>`;
}

function oneLine(value: string, label: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`${label} contains a newline`);
  return value;
}

export async function deliverMail(
  mail: Mail,
  source: { smtpUrl?: string; resendKey?: string; from: string; fetchImpl?: typeof fetch },
): Promise<"sent" | "skipped"> {
  const from = oneLine(source.from, "from");
  const subject = oneLine(mail.subject, "subject");
  const to = mail.to.map((address) => oneLine(address, "to"));
  if (source.resendKey) {
    await sendResend(source.resendKey, { from, to, subject, text: mail.text }, source.fetchImpl ?? fetch);
    return "sent";
  }
  if (source.smtpUrl) {
    await sendSmtp(source.smtpUrl, { from, to, subject, text: mail.text });
    return "sent";
  }
  return "skipped";
}

async function sendResend(
  key: string,
  mail: { from: string; to: string[]; subject: string; text: string },
  fetchImpl: typeof fetch,
): Promise<void> {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(mail),
  });
  if (!res.ok) throw new Error(`Resend returned ${res.status}`);
}

type Dialog = { write: (line: string) => void; read: () => Promise<string> };

async function submit(dialog: Dialog, mail: { from: string; to: string[]; subject: string; text: string }, auth: { user: string; pass: string } | null): Promise<void> {
  if (auth) {
    await expectCode(dialog, "AUTH LOGIN", "334");
    await expectCode(dialog, Buffer.from(auth.user).toString("base64"), "334");
    await expectCode(dialog, Buffer.from(auth.pass).toString("base64"), "235");
  }
  await expectCode(dialog, `MAIL FROM:<${bare(mail.from)}>`, "250");
  for (const address of mail.to) await expectCode(dialog, `RCPT TO:<${address}>`, "250");
  await expectCode(dialog, "DATA", "354");
  const body = [
    `From: ${mail.from}`,
    `To: ${mail.to.join(", ")}`,
    `Subject: ${mail.subject}`,
    ``,
    mail.text.replace(/^\./gm, ".."),
    `.`,
  ].join("\r\n");
  dialog.write(body);
  const accepted = await dialog.read();
  if (!accepted.startsWith("250")) throw new Error(`SMTP DATA: ${accepted.trim()}`);
  dialog.write("QUIT");
}

function bare(from: string): string {
  const match = from.match(/<([^>]+)>/);
  return match ? match[1] : from;
}

async function expectCode(dialog: Dialog, line: string, code: string): Promise<string> {
  dialog.write(line);
  const lines: string[] = [];
  for (;;) {
    const reply = await dialog.read();
    lines.push(reply);
    if (/^\d{3} /.test(reply)) break;
  }
  const text = lines.join("\n");
  if (!text.startsWith(code) && !lines.some((row) => row.startsWith(code))) {
    throw new Error(`SMTP ${line.split(" ")[0]}: ${text.trim()}`);
  }
  return text;
}

export async function sendSmtp(smtpUrl: string, mail: { from: string; to: string[]; subject: string; text: string }): Promise<void> {
  const url = new URL(smtpUrl);
  const implicitTls = url.protocol === "smtps:";
  const port = url.port ? Number(url.port) : implicitTls ? 465 : 587;
  const user = decodeURIComponent(url.username);
  const pass = decodeURIComponent(url.password);
  const auth = user ? { user, pass } : null;
  const socket = await openSmtp(url.hostname, port, implicitTls);
  try {
    let dialog = lineDialog(socket);
    const greeting = await dialog.read();
    if (!greeting.startsWith("220")) throw new Error(`SMTP greeting: ${greeting.trim()}`);
    let ehlo = await expectCode(dialog, "EHLO radar", "250");
    if (!implicitTls && /STARTTLS/i.test(ehlo)) {
      await expectCode(dialog, "STARTTLS", "220");
      const secure = tls.connect({ socket, servername: url.hostname });
      await new Promise<void>((resolve, reject) => {
        secure.once("secureConnect", () => resolve());
        secure.once("error", reject);
      });
      dialog = lineDialog(secure);
      ehlo = await expectCode(dialog, "EHLO radar", "250");
      await submit(dialog, mail, auth);
      secure.end();
      return;
    }
    await submit(dialog, mail, auth);
    void ehlo;
  } finally {
    socket.end();
  }
}

function openSmtp(host: string, port: number, implicitTls: boolean): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = implicitTls ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    const ready = implicitTls ? "secureConnect" : "connect";
    socket.once(ready, () => {
      socket.pause();
      resolve(socket);
    });
    socket.once("error", reject);
  });
}

function lineDialog(socket: net.Socket): Dialog {
  let pending = "";
  const waiters: ((line: string) => void)[] = [];
  socket.on("data", (chunk: Buffer) => {
    pending += chunk.toString("utf8");
    drain();
  });
  const drain = () => {
    let split = pending.indexOf("\r\n");
    while (split !== -1 && waiters.length > 0) {
      const line = pending.slice(0, split);
      pending = pending.slice(split + 2);
      waiters.shift()?.(line);
      split = pending.indexOf("\r\n");
    }
  };
  socket.resume();
  return {
    write: (line) => socket.write(`${line}\r\n`),
    read: () =>
      new Promise((resolve) => {
        const split = pending.indexOf("\r\n");
        if (split !== -1) {
          const line = pending.slice(0, split);
          pending = pending.slice(split + 2);
          resolve(line);
          return;
        }
        waiters.push(resolve);
      }),
  };
}
