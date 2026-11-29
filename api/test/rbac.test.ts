/**
 * End-to-end authorisation, event isolation, staff lifecycle and group admission tests.
 * Runs the real API against PGlite (see helpers/harness.ts). No Neon, no real email.
 *
 *   npm test --workspace=api
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- untyped JSON responses in assertions */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { startHarness, type Harness } from './helpers/harness';

let h: Harness;

const ID = {
  admin: '10000000-0000-4000-8000-000000000001',
  c1: '20000000-0000-4000-8000-000000000001',
  c2: '20000000-0000-4000-8000-000000000002',
  c3: '20000000-0000-4000-8000-000000000003',
  c4: '20000000-0000-4000-8000-000000000004',
  c5: '20000000-0000-4000-8000-000000000005',
  eventA: '30000000-0000-4000-8000-00000000000a',
  eventB: '30000000-0000-4000-8000-00000000000b',
  eventPast: '30000000-0000-4000-8000-0000000000cc',
  tSingle: '40000000-0000-4000-8000-000000000001',
  tGroup: '40000000-0000-4000-8000-000000000003',
  tPending: '40000000-0000-4000-8000-000000000004',
  tOther: '40000000-0000-4000-8000-000000000005',
  tRace: '40000000-0000-4000-8000-000000000006',
  waitA: '50000000-0000-4000-8000-000000000001',
};
const EMAIL = {
  admin: 'admin@hmo.test',
  partner: 'partner@partner.test',
  bouncer: 'bouncer@door.test',
  bouncer2: 'bouncer2@door.test',
  pastBouncer: 'late@door.test',
  customer: 'c1@customer.test',
};

const qr: Record<string, string> = {};
let adminToken: string;
let partnerToken: string;
let bouncerToken: string;
let signQrToken: typeof import('../src/services/qrToken').signQrToken;

before(async () => {
  h = await startHarness();
  ({ signQrToken } = await import('../src/services/qrToken'));
  const soon = new Date(Date.now() + 2 * 60 * 60 * 1000); // event in 2h
  const longAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);

  await h.pg.db.exec(`
    INSERT INTO users (id, email, name, phone_number, date_of_birth, platform_role) VALUES
      ('${ID.admin}', '${EMAIL.admin}', 'Ada Admin', NULL, NULL, 'hmo_admin'),
      ('${ID.c1}', '${EMAIL.customer}', 'Cara One', '+910000000001', '1990-01-01', 'user'),
      ('${ID.c2}', 'c2@customer.test', 'Dev Two', '+910000000002', '1991-01-01', 'user'),
      ('${ID.c3}', 'c3@customer.test', 'Eli Three', NULL, NULL, 'user'),
      ('${ID.c4}', 'c4@customer.test', 'Fay Four', NULL, NULL, 'user'),
      ('${ID.c5}', 'waitlister@customer.test', 'Gus Five', NULL, NULL, 'user');
    INSERT INTO events (id, title, slug, status, event_date, waitlisting_enabled, is_ticketing_closed) VALUES
      ('${ID.eventA}', 'Event A', 'event-a', 'published', '${soon.toISOString()}', false, false),
      ('${ID.eventB}', 'Event B', 'event-b', 'published', '${soon.toISOString()}', true, false),
      ('${ID.eventPast}', 'Past event', 'past-event', 'ended', '${longAgo.toISOString()}', true, true);
    INSERT INTO event_allowlist (event_id, user_id, ticket_price, payment_mode, booking_status, ticket_quantity) VALUES
      ('${ID.eventA}', '${ID.c1}', 175000, 'razorpay', 'Booked', 1),
      ('${ID.eventA}', '${ID.c2}', 450000, 'cash_div', 'Booked', 3),
      ('${ID.eventA}', '${ID.c3}', 175000, 'razorpay', 'invited', 1),
      ('${ID.eventA}', '${ID.c4}', 300000, 'razorpay', 'Booked', 3),
      ('${ID.eventB}', '${ID.c1}', 175000, 'razorpay', 'Booked', 1);
    INSERT INTO tickets (id, event_id, user_id, booking_status, quantity) VALUES
      ('${ID.tSingle}', '${ID.eventA}', '${ID.c1}', 'confirmed', 1),
      ('${ID.tGroup}', '${ID.eventA}', '${ID.c2}', 'confirmed', 3),
      ('${ID.tPending}', '${ID.eventA}', '${ID.c3}', 'pending', 1),
      ('${ID.tRace}', '${ID.eventA}', '${ID.c4}', 'confirmed', 3),
      ('${ID.tOther}', '${ID.eventB}', '${ID.c1}', 'confirmed', 1);
    INSERT INTO waitlist (id, event_id, name, email) VALUES
      ('${ID.waitA}', '${ID.eventA}', 'Gus Five', 'waitlister@customer.test');
    -- Orders for the seeded tickets, exactly as migration 0002 carries them over.
    INSERT INTO ticket_phases (event_id, name) SELECT id, 'Phase 1' FROM events;
    INSERT INTO ticket_options (event_id, phase_id, name, price_paise)
      SELECT p.event_id, p.id, 'Standard', 175000 FROM ticket_phases p;
    INSERT INTO orders (id, event_id, user_id, status, source, payment_mode, subtotal_paise, total_paise)
      SELECT t.id, t.event_id, t.user_id,
             CASE t.booking_status WHEN 'confirmed' THEN 'confirmed'::order_status ELSE 'expired'::order_status END,
             CASE WHEN a.payment_mode = 'razorpay' THEN 'online'::order_source ELSE 'manual'::order_source END,
             CASE WHEN a.payment_mode LIKE 'cash%' THEN 'cash' ELSE a.payment_mode END,
             a.ticket_price, a.ticket_price
      FROM tickets t JOIN event_allowlist a ON a.event_id = t.event_id AND a.user_id = t.user_id;
    INSERT INTO order_items (id, order_id, ticket_option_id, phase_id, option_name, passes, people_per_pass, unit_price_paise)
      SELECT t.id, t.id, o.id, o.phase_id, 'Standard', 1, t.quantity, a.ticket_price
      FROM tickets t JOIN ticket_options o ON o.event_id = t.event_id
      JOIN event_allowlist a ON a.event_id = t.event_id AND a.user_id = t.user_id;
    UPDATE tickets SET order_id = id, order_item_id = id;
  `);
  const ev = { eventDate: soon, endsAt: null };
  for (const [key, ticketId, eventId, userId] of [
    ['single', ID.tSingle, ID.eventA, ID.c1],
    ['group', ID.tGroup, ID.eventA, ID.c2],
    ['race', ID.tRace, ID.eventA, ID.c4],
    ['other', ID.tOther, ID.eventB, ID.c1],
  ] as const) {
    qr[key] = signQrToken({ id: ticketId, eventId, userId }, ev);
    await h.pg.db.query(`UPDATE tickets SET qr_code_token = $1 WHERE id = $2`, [qr[key], ticketId]);
  }
});

after(async () => {
  await h?.stop();
});

const customerToken = (userId: string, extra: Record<string, unknown> = {}) =>
  jwt.sign({ user_id: userId, token_version: 0, ...extra }, 'test-jwt-secret', { audience: 'hmo-customer', expiresIn: '1h' });

describe('authentication boundaries', () => {
  test('customer token cannot reach /admin', async () => {
    const r = await h.call('GET', '/admin/me', { token: customerToken(ID.c1) });
    assert.equal(r.status, 401);
  });

  test('unauthenticated /admin is rejected', async () => {
    assert.equal((await h.call('GET', '/admin/events')).status, 401);
  });

  test('customer without staff standing gets no staff OTP email and cannot log in', async () => {
    const before = h.sent.length;
    const r = await h.call('POST', '/auth/staff/send-otp', { body: { email: EMAIL.customer } });
    assert.equal(r.status, 200, 'response does not reveal standing');
    assert.equal(h.sent.length, before, 'no email sent');
    const v = await h.call('POST', '/auth/staff/verify-otp', { body: { email: EMAIL.customer, otp: '123456' } });
    assert.equal(v.status, 401);
  });

  test('legacy customer token {user_id, is_admin:true} keeps working as a customer but grants nothing', async () => {
    const legacy = jwt.sign({ user_id: ID.c3, is_admin: true }, 'test-jwt-secret', { expiresIn: '1h' });
    assert.equal((await h.call('GET', '/auth/me', { token: legacy })).status, 200);
    // c3 tries to read c1's ticket: is_admin claim is ignored.
    assert.equal((await h.call('GET', `/tickets/${ID.tSingle}`, { token: legacy })).status, 403);
    assert.equal((await h.call('GET', '/admin/me', { token: legacy })).status, 401);
  });

  test('HMO admin logs in via staff OTP and sees all events', async () => {
    adminToken = await h.staffLogin(EMAIL.admin);
    const me = await h.call('GET', '/admin/me', { token: adminToken });
    assert.equal(me.status, 200);
    assert.equal(me.json.platformRole, 'hmo_admin');
    const evs = await h.call('GET', '/admin/events', { token: adminToken });
    assert.equal(evs.json.events.length, 3);
  });

  test('staff token is rejected by customer APIs', async () => {
    assert.equal((await h.call('GET', '/auth/me', { token: adminToken })).status, 401);
  });

  test('expired staff session is rejected', async () => {
    const expired = jwt.sign({ user_id: ID.admin, token_version: 0 }, 'test-jwt-secret', {
      audience: 'hmo-staff',
      expiresIn: -10,
    });
    const r = await h.call('GET', '/admin/me', { token: expired });
    assert.equal(r.status, 401);
    assert.equal(r.json.code, 'session_expired');
  });

  test('wrong OTP is rejected; staff OTP is single-use', async () => {
    const before = h.sent.length;
    await h.call('POST', '/auth/staff/send-otp', { body: { email: EMAIL.admin } });
    const otp = /(\d{6})/.exec(h.sent[before].text!)![1];
    const wrong = otp === '000000' ? '111111' : '000000';
    assert.equal((await h.call('POST', '/auth/staff/verify-otp', { body: { email: EMAIL.admin, otp: wrong } })).status, 401);
    assert.equal((await h.call('POST', '/auth/staff/verify-otp', { body: { email: EMAIL.admin, otp } })).status, 200);
    assert.equal((await h.call('POST', '/auth/staff/verify-otp', { body: { email: EMAIL.admin, otp } })).status, 401);
  });
});

describe('staff invitations', () => {
  test('HMO admin invites a partner and a bouncer for Event A', async () => {
    for (const [email, role] of [
      [EMAIL.partner, 'partner'],
      [EMAIL.bouncer, 'bouncer'],
    ]) {
      const r = await h.call('POST', `/admin/events/${ID.eventA}/staff/invitations`, {
        token: adminToken,
        body: { email, role },
      });
      assert.equal(r.status, 201, r.text);
      assert.equal(r.json.email_sent, true);
      assert.ok(h.sent.some((m) => m.to === email && /team invitation/i.test(m.subject)));
    }
    const dup = await h.call('POST', `/admin/events/${ID.eventA}/staff/invitations`, {
      token: adminToken,
      body: { email: EMAIL.partner, role: 'partner' },
    });
    assert.equal(dup.status, 409);
  });

  test('phone invitations are refused clearly (no provider configured)', async () => {
    const r = await h.call('POST', `/admin/events/${ID.eventA}/staff/invitations`, {
      token: adminToken,
      body: { identifier_type: 'phone', phone: '+919999999999', role: 'bouncer' },
    });
    assert.equal(r.status, 501);
  });

  test('invitee gets access only after verifying the OTP; no customer side effects', async () => {
    // Before verification the partner has no user row and no access.
    const pre = await h.pg.db.query(`SELECT count(*)::int n FROM users WHERE email = $1`, [EMAIL.partner]);
    assert.equal((pre.rows[0] as { n: number }).n, 0);

    partnerToken = await h.staffLogin(EMAIL.partner);
    bouncerToken = await h.staffLogin(EMAIL.bouncer);

    const me = await h.call('GET', '/admin/me', { token: partnerToken });
    assert.equal(me.json.platformRole, 'user');
    assert.deepEqual(me.json.assignments.map((a: any) => [a.eventId, a.role]), [[ID.eventA, 'partner']]);

    // Event A has waitlisting off + ticketing open: customer login would auto-allowlist. Staff login must not.
    const allow = await h.pg.db.query(
      `SELECT count(*)::int n FROM event_allowlist a JOIN users u ON u.id = a.user_id WHERE u.email IN ($1, $2)`,
      [EMAIL.partner, EMAIL.bouncer]
    );
    assert.equal((allow.rows[0] as { n: number }).n, 0);
  });
});

describe('partner', () => {
  test('sees only assigned events', async () => {
    const r = await h.call('GET', '/admin/events', { token: partnerToken });
    assert.deepEqual(r.json.events.map((e: any) => e.id), [ID.eventA]);
    assert.equal((await h.call('GET', `/admin/events/${ID.eventA}`, { token: partnerToken })).status, 200);
    assert.equal((await h.call('GET', `/admin/events/${ID.eventB}`, { token: partnerToken })).status, 403);
    assert.equal((await h.call('GET', `/admin/events/${ID.eventB}/attendees`, { token: partnerToken })).status, 403);
    assert.equal((await h.call('GET', `/admin/events/${ID.eventB}/stats`, { token: partnerToken })).status, 403);
  });

  test('event detail hides internal payment config', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}`, { token: partnerToken });
    assert.ok(!('razorpayItemId' in r.json.event));
    assert.ok(r.json.permissions.includes('analytics.read'));
    assert.ok(!r.json.permissions.includes('events.update'));
  });

  test('attendee list: confirmed bookings, names and quantities only (no contact, DOB or payment details)', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}/attendees`, { token: partnerToken });
    assert.equal(r.status, 200);
    assert.equal(r.json.level, 'limited');
    assert.equal(r.json.attendees.length, 3, 'pending/invited row excluded');
    for (const a of r.json.attendees) {
      assert.deepEqual(Object.keys(a).sort(), ['admitted_count', 'booking_status', 'entry_status', 'name', 'quantity', 'user_id']);
    }
    assert.ok(!/1990-01-01|@customer\.test|\+91/.test(r.text), 'no DOB, email or phone anywhere');
  });

  test('export contains only permitted columns', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}/attendees/export`, { token: partnerToken });
    assert.equal(r.status, 200);
    const header = r.text.split('\n')[0];
    assert.equal(header, '"Name","Quantity","Admitted","Entry Status"');
    assert.ok(!/razorpay|cash_div|1750|Price|Payment|@customer\.test|\+91/i.test(r.text));
  });

  test('sees stats and revenue', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}/stats`, { token: partnerToken });
    assert.equal(r.status, 200);
    assert.equal(r.json.stats.total_booked, 3);
    assert.equal(r.json.stats.total_revenue, 175000 + 450000 + 300000);
    assert.equal(r.json.stats.total_entries, 7);
    assert.equal(r.json.stats.people_booked, 7);
  });

  test('cannot modify bookings, prices, payments, waitlist or event', async () => {
    const t = partnerToken;
    const checks = [
      ['PATCH', `/admin/events/${ID.eventA}/attendees/${ID.c1}/ticket-price`, { ticket_price: 1 }],
      ['PATCH', `/admin/events/${ID.eventA}/attendees/${ID.c1}/payment-mode`, { payment_mode: 'cash_div' }],
      ['PATCH', `/admin/events/${ID.eventA}/attendees/${ID.c1}/quantity`, { ticket_quantity: 5 }],
      ['POST', `/admin/events/${ID.eventA}/attendees`, { email: 'c3@customer.test', ticket_price: 0, payment_mode: 'razorpay' }],
      ['POST', `/admin/tickets/${ID.tPending}/force-confirm`, { reason: 'partner tries' }],
      ['GET', `/admin/events/${ID.eventA}/waitlist`, undefined],
      ['POST', `/admin/waitlist/${ID.waitA}/promote`, { ticket_price: 0, payment_mode: 'razorpay' }],
      ['PATCH', `/admin/events/${ID.eventA}`, { title: 'hacked' }],
      ['PATCH', `/admin/events/${ID.eventA}/ticketing`, { is_ticketing_closed: true }],
      ['POST', '/admin/events', { title: 'x', eventDate: new Date().toISOString(), defaultTicketPrice: 0 }],
      ['GET', '/admin/audit', undefined],
      ['GET', '/admin/staff', undefined],
    ] as const;
    for (const [m, p, body] of checks) {
      const r = await h.call(m, p, { token: t, body });
      assert.equal(r.status, 403, `${m} ${p} → ${r.status}`);
    }
  });

  test('can invite bouncers but not partners, only on own events', async () => {
    const p = await h.call('POST', `/admin/events/${ID.eventA}/staff/invitations`, {
      token: partnerToken,
      body: { email: 'other-partner@partner.test', role: 'partner' },
    });
    assert.equal(p.status, 403);
    const b = await h.call('POST', `/admin/events/${ID.eventA}/staff/invitations`, {
      token: partnerToken,
      body: { email: EMAIL.bouncer2, role: 'bouncer' },
    });
    assert.equal(b.status, 201);
    const other = await h.call('POST', `/admin/events/${ID.eventB}/staff/invitations`, {
      token: partnerToken,
      body: { email: 'x@door.test', role: 'bouncer' },
    });
    assert.equal(other.status, 403);
  });

  test('can scan and admit on own event, not others', async () => {
    const r = await h.call('POST', `/admin/events/${ID.eventA}/scan/lookup`, { token: partnerToken, body: { qr_token: qr.single } });
    assert.equal(r.status, 200);
    const a = await h.call('POST', `/admin/events/${ID.eventA}/scan/admit`, {
      token: partnerToken,
      body: { ticket_id: ID.tSingle, quantity: 1, method: 'qr' },
    });
    assert.equal(a.status, 200);
    assert.equal(a.json.remaining, 0);
    const b = await h.call('POST', `/admin/events/${ID.eventB}/scan/lookup`, { token: partnerToken, body: { qr_token: qr.other } });
    assert.equal(b.status, 403);
  });
});

describe('bouncer', () => {
  test('has no dashboard, event management, attendee contact, revenue or export', async () => {
    const t = bouncerToken;
    assert.deepEqual((await h.call('GET', '/admin/events', { token: t })).json.events, []);
    for (const p of [
      `/admin/events/${ID.eventA}`,
      `/admin/events/${ID.eventA}/stats`,
      `/admin/events/${ID.eventA}/attendees`,
      `/admin/events/${ID.eventA}/attendees/export`,
      `/admin/events/${ID.eventA}/waitlist`,
      `/admin/events/${ID.eventA}/staff`,
    ]) {
      assert.equal((await h.call('GET', p, { token: t })).status, 403, p);
    }
    const inv = await h.call('POST', `/admin/events/${ID.eventA}/staff/invitations`, {
      token: t,
      body: { email: 'y@door.test', role: 'bouncer' },
    });
    assert.equal(inv.status, 403);
  });

  test('attendee utility shows names and quantities only', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}/scan/attendees`, { token: bouncerToken });
    assert.equal(r.status, 200);
    assert.equal(r.json.attendees.length, 3);
    for (const a of r.json.attendees) assert.deepEqual(Object.keys(a).sort(), ['admitted_count', 'name', 'quantity']);
    assert.ok(!/@|\+91/.test(r.text), 'no emails or phone numbers');
  });

  test('entry counter is available', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}/entry-stats`, { token: bouncerToken });
    assert.equal(r.status, 200);
    assert.equal(r.json.stats.total_entries, 7);
    assert.ok(!('total_revenue' in r.json.stats));
  });

  test('cannot scan another event', async () => {
    const r = await h.call('POST', `/admin/events/${ID.eventB}/scan/lookup`, { token: bouncerToken, body: { qr_token: qr.other } });
    assert.equal(r.status, 403);
    const a = await h.call('POST', `/admin/events/${ID.eventB}/scan/admit`, {
      token: bouncerToken,
      body: { ticket_id: ID.tOther, quantity: 1, method: 'manual' },
    });
    assert.equal(a.status, 403);
  });
});

describe('group-pass admission', () => {
  const scan = (body: object) => h.call('POST', `/admin/events/${ID.eventA}/scan/lookup`, { token: bouncerToken, body });
  const admit = (ticket_id: string, quantity: number, method = 'qr') =>
    h.call('POST', `/admin/events/${ID.eventA}/scan/admit`, {
      token: bouncerToken,
      body: { ticket_id, quantity, method, device_id: 'test-device' },
    });

  test('lookup does not admit anyone', async () => {
    const r = await scan({ qr_token: qr.group });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.quantity, r.json.admitted_count, r.json.remaining], [3, 0, 3]);
    assert.equal(r.json.attendee_name, 'Dev Two');
    const again = await scan({ qr_token: qr.group });
    assert.equal(again.json.remaining, 3);
  });

  test('partial, then over-limit, then completing admission', async () => {
    let r = await admit(ID.tGroup, 2);
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.admitted_count, r.json.remaining], [2, 1]);

    r = await admit(ID.tGroup, 2);
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'exceeds_remaining');
    assert.equal(r.json.remaining, 1);

    r = await scan({ qr_token: qr.group });
    assert.equal(r.json.remaining, 1);

    r = await admit(ID.tGroup, 1);
    assert.deepEqual([r.status, r.json.remaining], [200, 0]);

    r = await scan({ qr_token: qr.group });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'fully_admitted');
    r = await admit(ID.tGroup, 1);
    assert.equal(r.json.code, 'fully_admitted');

    const row = await h.pg.db.query(`SELECT entry_status, admitted_count FROM tickets WHERE id = $1`, [ID.tGroup]);
    assert.deepEqual(row.rows[0], { entry_status: 'admitted', admitted_count: 3 });
  });

  test('single ticket already admitted (by partner earlier) is rejected', async () => {
    const r = await scan({ qr_token: qr.single });
    assert.equal(r.json.code, 'fully_admitted');
  });

  test('invalid, tampered, expired and superseded QR codes', async () => {
    assert.equal((await scan({ qr_token: 'not-a-jwt' })).json.code, 'qr_invalid');
    const forged = jwt.sign({ ticket_id: ID.tRace, event_id: ID.eventA }, 'wrong-secret');
    assert.equal((await scan({ qr_token: forged })).json.code, 'qr_invalid');
    const expired = jwt.sign({ ticket_id: ID.tRace, event_id: ID.eventA, exp: Math.floor(Date.now() / 1000) - 60 }, 'test-qr-secret');
    const e = await scan({ qr_token: expired });
    assert.deepEqual([e.status, e.json.code], [410, 'qr_expired']);
    const validButNotStored = jwt.sign({ ticket_id: ID.tRace, event_id: ID.eventA }, 'test-qr-secret', { expiresIn: '1h' });
    assert.equal((await scan({ qr_token: validButNotStored })).json.code, 'qr_superseded');
  });

  test('ticket for another event, pending ticket, unknown ticket', async () => {
    // Admin can scan everywhere, so this is purely the event check.
    const wrong = await h.call('POST', `/admin/events/${ID.eventA}/scan/lookup`, { token: adminToken, body: { qr_token: qr.other } });
    assert.deepEqual([wrong.status, wrong.json.code], [409, 'wrong_event']);
    const wrongAdmit = await h.call('POST', `/admin/events/${ID.eventA}/scan/admit`, {
      token: adminToken,
      body: { ticket_id: ID.tOther, quantity: 1, method: 'manual' },
    });
    assert.equal(wrongAdmit.json.code, 'wrong_event');
    assert.equal((await scan({ ticket_id: ID.tPending })).json.code, 'not_confirmed');
    assert.equal((await admit(ID.tPending, 1, 'manual')).json.code, 'not_confirmed');
    assert.equal((await scan({ ticket_id: '40000000-0000-4000-8000-0000000000ff' })).json.code, 'ticket_not_found');
    assert.equal((await scan({ ticket_id: 'garbage' })).json.code, 'ticket_not_found');
  });

  test('bad quantities are rejected', async () => {
    assert.equal((await admit(ID.tRace, 0)).status, 400);
    assert.equal((await admit(ID.tRace, 1.5)).status, 400);
    assert.equal((await admit(ID.tRace, 4)).json.code, 'exceeds_remaining');
  });

  test('simultaneous admissions from several devices never exceed the booked quantity', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => admit(ID.tRace, 1)));
    const ok = results.filter((r) => r.status === 200).length;
    assert.equal(ok, 3);
    assert.ok(results.filter((r) => r.status !== 200).every((r) => ['fully_admitted', 'exceeds_remaining'].includes(r.json.code)));
    const row = await h.pg.db.query(`SELECT admitted_count FROM tickets WHERE id = $1`, [ID.tRace]);
    assert.equal((row.rows[0] as { admitted_count: number }).admitted_count, 3);
    const adm = await h.pg.db.query(`SELECT coalesce(sum(quantity),0)::int n FROM ticket_admissions WHERE ticket_id = $1`, [ID.tRace]);
    assert.equal((adm.rows[0] as { n: number }).n, 3);
  });

  test('each admission is recorded with staff member, quantity and time', async () => {
    const r = await h.pg.db.query<{ quantity: number; email: string; method: string; device_id: string }>(
      `SELECT a.quantity, u.email, a.method, a.device_id FROM ticket_admissions a JOIN users u ON u.id = a.admitted_by
       WHERE a.ticket_id = $1 ORDER BY a.created_at`,
      [ID.tGroup]
    );
    assert.deepEqual(r.rows.map((x) => [x.quantity, x.email, x.method, x.device_id]), [
      [2, EMAIL.bouncer, 'qr', 'test-device'],
      [1, EMAIL.bouncer, 'qr', 'test-device'],
    ]);
  });
});

describe('HMO admin', () => {
  test('full attendee data and full export', async () => {
    const r = await h.call('GET', `/admin/events/${ID.eventA}/attendees?sort=ticket_price&order=desc`, { token: adminToken });
    assert.equal(r.json.level, 'full');
    assert.equal(r.json.attendees.length, 4, 'includes invited row');
    assert.deepEqual(r.json.attendees.map((a: any) => a.ticket_price), [450000, 300000, 175000, 175000], 'numeric sort');
    const csv = await h.call('GET', `/admin/events/${ID.eventA}/attendees/export`, { token: adminToken });
    assert.match(csv.text.split('\n')[0], /Ticket Price \(INR\)","Payment Mode","Booking Status"$/);
  });

  test('create and edit events (incl. youtube_url and ends_at)', async () => {
    const c = await h.call('POST', '/admin/events', {
      token: adminToken,
      body: { title: 'New gig', eventDate: '2027-01-10T18:00:00.000Z' },
    });
    assert.equal(c.status, 201);
    assert.equal(c.json.event.status, 'draft');
    assert.equal(c.json.event.slug, 'new-gig');
    const id = c.json.event.id;
    const e = await h.call('PATCH', `/admin/events/${id}`, {
      token: adminToken,
      body: { mapsUrl: 'https://maps.example/x', endsAt: '2027-01-11T02:00:00.000Z', title: 'New gig (edited)' },
    });
    assert.equal(e.status, 200, e.text);
    assert.equal(e.json.event.mapsUrl, 'https://maps.example/x');
    const bad = await h.call('PATCH', `/admin/events/${id}`, { token: adminToken, body: { endsAt: '2026-01-01T00:00:00.000Z' } });
    assert.equal(bad.status, 400);
    const js = await h.call('PATCH', `/admin/events/${id}`, { token: adminToken, body: { mapsUrl: 'javascript:alert(1)' } });
    assert.equal(js.status, 400);
    // Optional fields can be removed again.
    await h.call('PATCH', `/admin/events/${id}`, { token: adminToken, body: { location: 'Somewhere', venue: 'Club', ageLimit: '21+' } });
    const cleared = await h.call('PATCH', `/admin/events/${id}`, {
      token: adminToken,
      body: { location: null, venue: '', mapsUrl: null, endsAt: null, capacity: null, ageLimit: null },
    });
    assert.equal(cleared.status, 200, cleared.text);
    for (const f of ['location', 'venue', 'mapsUrl', 'endsAt', 'capacity', 'ageLimit']) assert.equal(cleared.json.event[f], null, f);
  });

  test('open/close ticketing and waitlisting', async () => {
    assert.equal((await h.call('PATCH', `/admin/events/${ID.eventB}/ticketing`, { token: adminToken, body: { is_ticketing_closed: true } })).status, 200);
    assert.equal((await h.call('PATCH', `/admin/events/${ID.eventB}/ticketing`, { token: adminToken, body: { is_ticketing_closed: false } })).status, 200);
    assert.equal((await h.call('PATCH', `/admin/events/${ID.eventB}/toggle-waitlisting`, { token: adminToken, body: { waitlisting_enabled: true } })).status, 200);
  });

  test('price, payment mode and quantity edits are validated and audited', async () => {
    const base = `/admin/events/${ID.eventA}/attendees/${ID.c3}`;
    assert.equal((await h.call('PATCH', `${base}/ticket-price`, { token: adminToken, body: { ticket_price: 12.5 } })).status, 400);
    assert.equal((await h.call('PATCH', `${base}/ticket-price`, { token: adminToken, body: { ticket_price: 200000 } })).status, 200);
    assert.equal((await h.call('PATCH', `${base}/payment-mode`, { token: adminToken, body: { payment_mode: 'bitcoin' } })).status, 400);
    assert.equal((await h.call('PATCH', `${base}/payment-mode`, { token: adminToken, body: { payment_mode: 'cash_ted' } })).status, 200);
    assert.equal((await h.call('PATCH', `${base}/quantity`, { token: adminToken, body: { ticket_quantity: 2 } })).status, 200);
    // Cannot shrink a group below what has already been admitted.
    const shrink = await h.call('PATCH', `/admin/events/${ID.eventA}/attendees/${ID.c2}/quantity`, { token: adminToken, body: { ticket_quantity: 2 } });
    assert.equal(shrink.json.code, 'below_admitted');
  });

  test('waitlist promotion: validation, event binding, transactional, once only', async () => {
    const p = `/admin/waitlist/${ID.waitA}/promote`;
    assert.equal((await h.call('POST', p, { token: adminToken, body: { ticket_price: 0, payment_mode: 'paypal' } })).status, 400);
    const mismatch = await h.call('POST', p, { token: adminToken, body: { event_id: ID.eventB, ticket_price: 0, payment_mode: 'razorpay' } });
    assert.equal(mismatch.status, 400);
    const ok = await h.call('POST', p, { token: adminToken, body: { ticket_price: 175000, payment_mode: 'razorpay', ticket_quantity: 2 } });
    assert.equal(ok.status, 200, ok.text);
    const again = await h.call('POST', p, { token: adminToken, body: { ticket_price: 175000, payment_mode: 'razorpay' } });
    assert.equal(again.status, 409);
    const row = await h.pg.db.query(`SELECT ticket_quantity FROM event_allowlist WHERE event_id = $1 AND user_id = $2`, [ID.eventA, ID.c5]);
    assert.equal((row.rows[0] as { ticket_quantity: number }).ticket_quantity, 2);
  });

  test('force-confirm requires a reason, confirms, issues a verifiable QR', async () => {
    const p = `/admin/tickets/${ID.tPending}/force-confirm`;
    assert.equal((await h.call('POST', p, { token: adminToken, body: {} })).status, 400);
    const r = await h.call('POST', p, { token: adminToken, body: { reason: 'Paid in cash at the door' } });
    assert.equal(r.status, 200, r.text);
    const lookup = await h.call('POST', `/admin/events/${ID.eventA}/scan/lookup`, { token: bouncerToken, body: { ticket_id: ID.tPending } });
    assert.equal(lookup.status, 200);
    const row = await h.pg.db.query<{ qr_code_token: string }>(`SELECT qr_code_token FROM tickets WHERE id = $1`, [ID.tPending]);
    const byQr = await h.call('POST', `/admin/events/${ID.eventA}/scan/lookup`, { token: bouncerToken, body: { qr_token: row.rows[0].qr_code_token } });
    assert.equal(byQr.status, 200);
  });

  test('audit log records sensitive actions without customer contact data', async () => {
    const r = await h.call('GET', '/admin/audit?limit=200', { token: adminToken });
    assert.equal(r.status, 200);
    const actions = new Set(r.json.entries.map((e: any) => e.action));
    for (const a of [
      'staff.invite', 'staff.invitation_accepted', 'ticket.admit', 'attendee.price_changed',
      'attendee.payment_mode_changed', 'attendee.quantity_changed', 'waitlist.promote', 'ticket.force_confirm',
      'event.create', 'event.update', 'event.ticketing_changed', 'attendees.export',
    ]) {
      assert.ok(actions.has(a), `missing audit action ${a}`);
    }
    const details = JSON.stringify(r.json.entries.map((e: any) => e.details));
    assert.ok(!/customer\.test|\+91|1990-01-01/.test(details), 'no customer PII in audit details');
  });
});

describe('revocation, expiry and forced logout', () => {
  test('revoked bouncer loses access on the next request', async () => {
    const staff = await h.call('GET', `/admin/events/${ID.eventA}/staff`, { token: adminToken });
    const b = staff.json.staff.find((s: any) => s.email === EMAIL.bouncer);
    // Partner may revoke bouncers.
    const r = await h.call('DELETE', `/admin/events/${ID.eventA}/staff/${b.id}`, { token: partnerToken });
    assert.equal(r.status, 200);
    const after = await h.call('POST', `/admin/events/${ID.eventA}/scan/lookup`, { token: bouncerToken, body: { ticket_id: ID.tRace } });
    assert.equal(after.status, 403);
    assert.equal(after.json.code, 'no_staff_access');
  });

  test('partner cannot revoke a partner; admin can, and the partner loses access', async () => {
    const staff = await h.call('GET', `/admin/events/${ID.eventA}/staff`, { token: adminToken });
    const p = staff.json.staff.find((s: any) => s.email === EMAIL.partner);
    assert.equal((await h.call('DELETE', `/admin/events/${ID.eventA}/staff/${p.id}`, { token: partnerToken })).status, 403);
    // Re-login first, to prove revocation (not token expiry) is what blocks access.
    const fresh = await h.staffLogin(EMAIL.partner);
    assert.equal((await h.call('DELETE', `/admin/events/${ID.eventA}/staff/${p.id}`, { token: adminToken })).status, 200);
    assert.equal((await h.call('GET', `/admin/events/${ID.eventA}`, { token: fresh })).status, 403);
    // And cannot log in again.
    const before = h.sent.length;
    await h.call('POST', '/auth/staff/send-otp', { body: { email: EMAIL.partner } });
    assert.equal(h.sent.length, before, 'no OTP for revoked staff');
  });

  test('bouncer access expires automatically after the event', async () => {
    const r = await h.call('POST', `/admin/events/${ID.eventPast}/staff/invitations`, {
      token: adminToken,
      body: { email: EMAIL.pastBouncer, role: 'bouncer' },
    });
    assert.equal(r.status, 201);
    // The invitation is accepted at login, but the assignment is already past its effective expiry.
    const before = h.sent.length;
    await h.call('POST', '/auth/staff/send-otp', { body: { email: EMAIL.pastBouncer } });
    const otp = /(\d{6})/.exec(h.sent[before].text!)![1];
    const v = await h.call('POST', '/auth/staff/verify-otp', { body: { email: EMAIL.pastBouncer, otp } });
    assert.equal(v.status, 403);
    assert.equal(v.json.code, 'no_staff_access');
  });

  test('explicit expiry on an assignment is enforced', async () => {
    // Logging in accepts the invitation the partner sent earlier.
    const token = await h.staffLogin(EMAIL.bouncer2);
    assert.equal((await h.call('GET', `/admin/events/${ID.eventA}/entry-stats`, { token })).status, 200);
    await h.pg.db.query(
      `UPDATE event_staff SET expires_at = now() - interval '1 minute'
       WHERE user_id = (SELECT id FROM users WHERE email = $1) AND revoked_at IS NULL`,
      [EMAIL.bouncer2]
    );
    assert.equal((await h.call('GET', `/admin/events/${ID.eventA}/entry-stats`, { token })).status, 403);
  });

  test('staff OTP requests are rate limited (3 per 10 minutes)', async () => {
    await h.resetStaffRateLimit(EMAIL.admin);
    for (let i = 0; i < 3; i++) {
      assert.equal((await h.call('POST', '/auth/staff/send-otp', { body: { email: EMAIL.admin } })).status, 200);
    }
    const r = await h.call('POST', '/auth/staff/send-otp', { body: { email: EMAIL.admin } });
    assert.equal(r.status, 429);
  });

  test('forced logout invalidates existing sessions immediately', async () => {
    await h.resetStaffRateLimit(EMAIL.admin);
    const second = await h.staffLogin(EMAIL.admin);
    assert.equal((await h.call('GET', '/admin/me', { token: second })).status, 200);
    const r = await h.call('POST', '/admin/me/logout-all', { token: second });
    assert.equal(r.status, 200);
    const dead = await h.call('GET', '/admin/me', { token: second });
    assert.equal(dead.status, 401);
    assert.equal(dead.json.code, 'session_revoked');
    assert.equal((await h.call('GET', '/admin/me', { token: adminToken })).status, 401, 'all sessions, not just one');
    adminToken = await h.staffLogin(EMAIL.admin);
    assert.equal((await h.call('GET', '/admin/me', { token: adminToken })).status, 200);
  });

  test('admin can force-logout another user (customer sessions too)', async () => {
    const t = customerToken(ID.c1);
    assert.equal((await h.call('GET', '/auth/me', { token: t })).status, 200);
    assert.equal((await h.call('POST', `/admin/users/${ID.c1}/force-logout`, { token: adminToken })).status, 200);
    assert.equal((await h.call('GET', '/auth/me', { token: t })).status, 401);
  });
});

describe('robustness', () => {
  test('malformed ids return 404 instead of crashing', async () => {
    assert.equal((await h.call('GET', '/admin/events/not-a-uuid', { token: adminToken })).status, 404);
    assert.equal((await h.call('GET', '/qr/not-a-uuid')).status, 404);
    assert.equal((await h.call('GET', '/health')).status, 200);
  });
});
