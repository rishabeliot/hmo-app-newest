/**
 * Integration harness: the real Express app (createApp) against a disposable PGlite
 * database migrated with the real migrations, real local Redis (logical DB 15, flushed),
 * and Resend intercepted at fetch() so no email leaves the machine.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { startPglite } from './pglite';

export type SentEmail = { to: string; subject: string; text?: string; html?: string };

export type Harness = Awaited<ReturnType<typeof startHarness>>;

const ROOT = path.resolve(__dirname, '../../..');

export async function startHarness() {
  const pg = await startPglite();
  await promisify(execFile)('npx', ['drizzle-kit', 'migrate'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: pg.url },
  });

  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: pg.url,
    JWT_SECRET: 'test-jwt-secret',
    QR_HMAC_SECRET: 'test-qr-secret',
    RESEND_API_KEY: 're_test_dummy',
    EMAIL_FROM: 'test@example.test',
    REDIS_URL: 'redis://127.0.0.1:6379/15',
    CORS_ORIGIN: 'http://localhost:3000',
  });
  delete process.env.WATI_API_URL;
  delete process.env.WATI_API_TOKEN;

  // Capture outgoing email instead of calling Resend.
  const sent: SentEmail[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('https://api.resend.com')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      sent.push({ to: Array.isArray(body.to) ? body.to[0] : body.to, subject: body.subject, text: body.text, html: body.html });
      return new Response(JSON.stringify({ id: `email_${sent.length}` }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const redis = (await import('../../src/services/redis')).default;
  await redis.flushdb();

  const { createApp } = await import('../../src/app');
  const server: Server = await new Promise((resolve) => {
    const s = createApp().listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(method: string, p: string, opts: { token?: string; body?: unknown } = {}) {
    const res = await realFetch(base + p, {
      method,
      headers: {
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests assert on arbitrary JSON
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* CSV or empty */
    }
    return { status: res.status, json, text, headers: res.headers };
  }

  /** Full staff OTP login using the code captured from the outgoing email. */
  async function staffLogin(email: string): Promise<string> {
    const before = sent.length;
    const r1 = await call('POST', '/auth/staff/send-otp', { body: { email } });
    if (r1.status !== 200) throw new Error(`send-otp ${r1.status} ${r1.text}`);
    const mail = sent.slice(before).find((m) => m.to === email && /team login code/i.test(m.subject));
    if (!mail) throw new Error(`no staff OTP email sent to ${email}`);
    const otp = /(\d{6})/.exec(mail.text ?? '')![1];
    const r2 = await call('POST', '/auth/staff/verify-otp', { body: { email, otp } });
    if (r2.status !== 200) throw new Error(`verify-otp ${r2.status} ${r2.text}`);
    return r2.json.token;
  }

  /** Tests log the same staff in more than 3 times in 10 minutes; reset that one limiter key. */
  async function resetStaffRateLimit(email: string) {
    await redis.del(`staff_otp_rl:${email}`);
  }

  async function stop() {
    await new Promise((r) => server.close(r));
    await redis.flushdb();
    redis.disconnect();
    globalThis.fetch = realFetch;
    const g = globalThis as unknown as { client?: { end: (o: { timeout: number }) => Promise<void> } };
    await g.client?.end({ timeout: 1 });
    await pg.stop();
  }

  return { pg, call, staffLogin, resetStaffRateLimit, sent, stop };
}
