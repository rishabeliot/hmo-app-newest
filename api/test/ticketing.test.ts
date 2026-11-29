/* eslint-disable @typescript-eslint/no-explicit-any -- untyped JSON responses in assertions */
/**
 * Event configuration, phases / ticket options, manual bookings, inventory rules,
 * frozen prices, auto-open, role permissions and the old-checkout bridge (stage A).
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { startHarness, type Harness } from './helpers/harness';
import { orderTotals, passBreakdown, startingPrice, type FeeConfig } from '../../lib/pricing';

let h: Harness;
let admin: string;
let partner: string;
let eventId: string;
let phase1: string;
let phase2: string;
let single: string; // ₹1,800, 1 person, qty 5
let group: string; // ₹4,500, 3 people, qty 2

const ADMIN = 'admin@hmo.test';
const PARTNER = 'partner@partner.test';
const CUSTOMER_ID = '20000000-0000-4000-8000-0000000000c1';

before(async () => {
  h = await startHarness();
  await h.pg.db.exec(`
    INSERT INTO users (email, platform_role) VALUES ('${ADMIN}', 'hmo_admin');
    INSERT INTO users (id, email, name, phone_number) VALUES ('${CUSTOMER_ID}', 'buyer@customer.test', 'Bea Buyer', '+910000000009');
  `);
  admin = await h.staffLogin(ADMIN);
});
after(async () => h?.stop());

const call = (m: string, p: string, body?: unknown, token = admin) => h.call(m, p, { token, body });

describe('pricing maths (lib/pricing)', () => {
  const base: FeeConfig = { feeType: 'percent', feeValue: 500, feeApplies: 'per_pass', gstRateBp: 1800, gstAppliesTo: 'fee', priceDisplay: 'separate' };

  test('percent fee per pass, GST on the fee only', () => {
    assert.deepEqual(passBreakdown(180000, base), { price: 180000, fee: 9000, gst: 1620, total: 190620, display: 180000 });
  });
  test('GST on ticket + fee, price shown inclusive', () => {
    const b = passBreakdown(180000, { ...base, gstAppliesTo: 'ticket_and_fee', priceDisplay: 'included' });
    assert.deepEqual(b, { price: 180000, fee: 9000, gst: 34020, total: 223020, display: 223020 });
  });
  test('flat per-order fee is charged once, with GST on it', () => {
    const t = orderTotals([{ unitPricePaise: 100000, passes: 2 }], { ...base, feeType: 'flat', feeValue: 5000, feeApplies: 'per_order' });
    assert.deepEqual([t.subtotal, t.fee, t.orderFee, t.gst, t.total], [200000, 5000, 5000, 900, 205900]);
  });
  test('"onwards" price prefers single passes, falls back to any pass', () => {
    const opts = [
      { pricePaise: 400000, peoplePerPass: 3, available: true },
      { pricePaise: 180000, peoplePerPass: 1, available: true },
      { pricePaise: 150000, peoplePerPass: 1, available: false },
    ];
    assert.equal(startingPrice(opts, { ...base, feeType: 'none' }), 180000);
    assert.equal(startingPrice([opts[0]], { ...base, feeType: 'none' }), 400000);
    assert.equal(startingPrice([], base), null);
  });
});

describe('event details', () => {
  test('create makes a draft with an auto slug; duplicate titles get a suffix', async () => {
    const a = await call('POST', '/admin/events', { title: 'Sunset Session!', eventDate: new Date(Date.now() + 7 * 864e5).toISOString() });
    assert.equal(a.status, 201, a.text);
    assert.deepEqual([a.json.event.slug, a.json.event.status], ['sunset-session', 'draft']);
    eventId = a.json.event.id;
    const b = await call('POST', '/admin/events', { title: 'Sunset Session', eventDate: new Date().toISOString() });
    assert.equal(b.json.event.slug, 'sunset-session-2');
    const clash = await call('PATCH', `/admin/events/${b.json.event.id}`, { slug: 'sunset-session' });
    assert.equal(clash.status, 409);
    assert.equal((await call('PATCH', `/admin/events/${eventId}`, { slug: 'Bad Slug' })).status, 400);
  });

  test('drafts are hidden from customers; publishing shows them', async () => {
    const list = async () => {
      const r = await h.call('GET', '/events');
      return [r.json.upcoming, ...r.json.past].filter(Boolean).map((e: any) => e.id);
    };
    assert.ok(!(await list()).includes(eventId));
    assert.equal((await call('PATCH', `/admin/events/${eventId}`, { status: 'published' })).status, 200);
    assert.ok((await list()).includes(eventId));
  });

  test('page content lists, venue and times are saved and validated', async () => {
    const r = await call('PATCH', `/admin/events/${eventId}`, {
      shortDescription: 'A sunset set on the terrace',
      lineup: [{ name: 'DJ One', role: 'Closing set', setTime: '10 PM' }, { name: 'DJ Two' }],
      thingsToKnow: ['ID required', 'No re-entry'],
      faqs: [{ question: 'Parking?', answer: 'Limited.' }],
      ageLimit: '21+',
      city: 'Bengaluru',
      doorsOpenAt: new Date(Date.now() + 7 * 864e5 + 16 * 36e5).toISOString(),
      startsAt: new Date(Date.now() + 7 * 864e5 + 18 * 36e5).toISOString(),
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.event.lineup.length, 2);
    assert.match(r.json.event.timeDisplay, /^Doors .* · Starts /);
    assert.equal((await call('PATCH', `/admin/events/${eventId}`, { lineup: [{ role: 'no name' }] })).status, 400);
    assert.equal((await call('PATCH', `/admin/events/${eventId}`, { faqs: [{ question: 'Q only' }] })).status, 400);
    const bad = await call('PATCH', `/admin/events/${eventId}`, {
      doorsOpenAt: new Date(Date.now() + 9 * 864e5).toISOString(),
    });
    assert.equal(bad.status, 400, 'doors after start');
    const cleared = await call('PATCH', `/admin/events/${eventId}`, { lineup: [], ageLimit: null });
    assert.deepEqual([cleared.json.event.lineup, cleared.json.event.ageLimit], [[], null]);
  });

  test('only one featured event', async () => {
    const other = await call('POST', '/admin/events', { title: 'Other', eventDate: new Date().toISOString(), isFeatured: true });
    assert.equal(other.json.event.isFeatured, true);
    await call('PATCH', `/admin/events/${eventId}`, { isFeatured: true });
    const o = await call('GET', `/admin/events/${other.json.event.id}`);
    assert.equal(o.json.event.isFeatured, false);
    const me = await call('GET', `/admin/events/${eventId}`);
    assert.deepEqual([me.json.event.isFeatured, me.json.event.isUpcoming], [true, true]);
  });
});

describe('phases and ticket options', () => {
  test('create phases and options', async () => {
    const p1 = await call('POST', `/admin/events/${eventId}/phases`, { name: 'Early bird', passCap: 6, autoOpenNext: true });
    const p2 = await call('POST', `/admin/events/${eventId}/phases`, { name: 'Phase 2', status: 'closed' });
    assert.equal(p1.status, 201, p1.text);
    phase1 = p1.json.phase.id;
    phase2 = p2.json.phase.id;
    assert.deepEqual([p1.json.phase.sortOrder, p2.json.phase.sortOrder], [0, 1]);
    const s = await call('POST', `/admin/phases/${phase1}/options`, { name: 'Entry before 6 PM', pricePaise: 180000, quantity: 5, description: 'Valid till 6' });
    const g = await call('POST', `/admin/phases/${phase1}/options`, { name: 'Group of 3', pricePaise: 450000, peoplePerPass: 3, quantity: 2 });
    assert.equal(s.status, 201, s.text);
    single = s.json.option.id;
    group = g.json.option.id;
    await call('POST', `/admin/phases/${phase2}/options`, { name: 'Regular', pricePaise: 200000 });
    assert.equal((await call('POST', `/admin/phases/${phase1}/options`, { name: 'x', pricePaise: 1, minPerOrder: 3, maxPerOrder: 2 })).status, 400);
  });

  test('ticketing view: states, remaining and "onwards" price', async () => {
    await call('PATCH', `/admin/events/${eventId}`, { capacity: 12, fewLeftThreshold: 3 });
    const t = await call('GET', `/admin/events/${eventId}/ticketing`);
    assert.equal(t.status, 200, t.text);
    assert.equal(t.json.state, 'on_sale');
    const [p1, p2] = t.json.phases;
    assert.deepEqual([p1.state, p2.state], ['open', 'closed']);
    assert.deepEqual(p1.options.map((o: any) => [o.name, o.remaining, o.state]), [
      ['Entry before 6 PM', 5, 'open'],
      ['Group of 3', 2, 'open'],
    ]);
    assert.equal(p2.options[0].state, 'unavailable');
    assert.equal(t.json.startingPrice, 180000);
  });

  test('fees change customer prices and the onwards price', async () => {
    assert.equal(
      (await call('PATCH', `/admin/events/${eventId}`, { feeType: 'percent', feeValue: 500, gstRateBp: 1800, priceDisplay: 'included' })).status,
      200
    );
    const t = await call('GET', `/admin/events/${eventId}/ticketing`);
    assert.equal(t.json.startingPrice, 190620);
    assert.equal(t.json.phases[0].options[0].customerPrice.total, 190620);
    assert.equal((await call('PATCH', `/admin/events/${eventId}`, { feeType: 'percent', feeValue: 20000 })).status, 400, '>100%');
  });
});

describe('manual bookings and inventory', () => {
  let orderId: string;

  test('cash booking: totals with fees, one QR per option bought, scannable', async () => {
    const r = await call('POST', `/admin/events/${eventId}/bookings`, {
      email: 'walkin@customer.test',
      name: 'Walk In',
      payment_mode: 'cash',
      items: [{ option_id: single, passes: 2 }, { option_id: group, passes: 1 }],
    });
    assert.equal(r.status, 201, r.text);
    orderId = r.json.orderId;
    assert.equal(r.json.tickets.length, 2, 'one ticket (QR) per option');
    assert.deepEqual(r.json.tickets.map((t: any) => t.people).sort(), [2, 3]);
    const [o] = (await h.pg.db.query<any>(`SELECT subtotal_paise, fee_paise, gst_paise, total_paise, status, source FROM orders WHERE id = $1`, [orderId])).rows;
    // subtotal 2×180000 + 450000 = 810000; fee 5% = 40500; GST 18% of fee = 7290
    assert.deepEqual(o, { subtotal_paise: 810000, fee_paise: 40500, gst_paise: 7290, total_paise: 857790, status: 'confirmed', source: 'manual' });
    const groupTicket = r.json.tickets.find((t: any) => t.people === 3);
    const look = await call('POST', `/admin/events/${eventId}/scan/lookup`, { ticket_id: groupTicket.ticketId });
    assert.equal(look.status, 200, look.text);
    assert.deepEqual([look.json.pass_name, look.json.quantity], ['Group of 3', 3]);
    const qr = await call('GET', `/admin/tickets/${groupTicket.ticketId}/qr`);
    assert.equal(qr.status, 200);
    assert.equal(qr.headers.get('content-type'), 'image/png');
  });

  test('complimentary booking is free', async () => {
    const r = await call('POST', `/admin/events/${eventId}/bookings`, { email: 'guest@customer.test', payment_mode: 'complimentary', items: [{ option_id: single, passes: 1 }] });
    assert.equal(r.status, 201, r.text);
    const [o] = (await h.pg.db.query<any>(`SELECT total_paise FROM orders WHERE id = $1`, [r.json.orderId])).rows;
    assert.equal(o.total_paise, 0);
  });

  test('never oversells: option quantity, phase cap and capacity', async () => {
    // sold so far: single 3 of 5, group 1 of 2 → phase 4 of 6 passes; people 3 + 3 = 6 of 12
    const tooMany = await call('POST', `/admin/events/${eventId}/bookings`, { email: 'x@customer.test', payment_mode: 'cash', items: [{ option_id: single, passes: 3 }] });
    assert.deepEqual([tooMany.status, tooMany.json.code], [409, 'insufficient_inventory']);
    const cap = await call('POST', `/admin/events/${eventId}/bookings`, { email: 'x@customer.test', payment_mode: 'cash', items: [{ option_id: single, passes: 2 }, { option_id: group, passes: 1 }] });
    assert.equal(cap.status, 409, 'phase cap of 6 passes');
    await call('PATCH', `/admin/events/${eventId}`, { capacity: 8 });
    const people = await call('POST', `/admin/events/${eventId}/bookings`, { email: 'x@customer.test', payment_mode: 'cash', items: [{ option_id: group, passes: 1 }] });
    assert.equal(people.status, 409, 'capacity: 6 + 3 > 8');
    assert.equal((await call('PATCH', `/admin/events/${eventId}`, { capacity: 5 })).json.code, 'below_sold');
    await call('PATCH', `/admin/events/${eventId}`, { capacity: 20 });
  });

  test('quantities cannot drop below sold; sold options/phases cannot be deleted', async () => {
    assert.equal((await call('PATCH', `/admin/options/${single}`, { quantity: 2 })).json.code, 'below_sold');
    assert.equal((await call('PATCH', `/admin/phases/${phase1}`, { passCap: 3 })).json.code, 'below_sold');
    assert.equal((await call('DELETE', `/admin/options/${single}`)).json.code, 'has_sales');
    assert.equal((await call('DELETE', `/admin/phases/${phase1}`)).json.code, 'has_sales');
    const spare = await call('POST', `/admin/phases/${phase1}/options`, { name: 'Spare', pricePaise: 1000 });
    assert.equal((await call('DELETE', `/admin/options/${spare.json.option.id}`)).status, 200);
  });

  test('later price changes never change existing bookings', async () => {
    await call('PATCH', `/admin/options/${single}`, { pricePaise: 250000, peoplePerPass: 2 });
    await call('PATCH', `/admin/events/${eventId}`, { feeType: 'none' });
    const [o] = (await h.pg.db.query<any>(`SELECT total_paise FROM orders WHERE id = $1`, [orderId])).rows;
    assert.equal(o.total_paise, 857790);
    const items = (await h.pg.db.query<any>(`SELECT option_name, unit_price_paise, people_per_pass FROM order_items WHERE order_id = $1 ORDER BY option_name`, [orderId])).rows;
    assert.deepEqual(items, [
      { option_name: 'Entry before 6 PM', unit_price_paise: 180000, people_per_pass: 1 },
      { option_name: 'Group of 3', unit_price_paise: 450000, people_per_pass: 3 },
    ]);
    await call('PATCH', `/admin/options/${single}`, { pricePaise: 180000, peoplePerPass: 1 });
  });

  test('auto-open next phase when the phase sells out (once)', async () => {
    // phase 1 so far: cash 2 + 1, comp 1 = 4 of 6 passes → sell the last 2
    const r = await call('POST', `/admin/events/${eventId}/bookings`, { email: 'last@customer.test', payment_mode: 'upi', items: [{ option_id: single, passes: 2 }] });
    assert.equal(r.status, 201, r.text);
    const t = await call('GET', `/admin/events/${eventId}/ticketing`);
    assert.deepEqual(t.json.phases.map((p: any) => p.state), ['sold_out', 'open']);
    // Admin closes phase 2 again: auto-open must not fire a second time.
    await call('PATCH', `/admin/phases/${phase2}`, { status: 'closed' });
    const t2 = await call('GET', `/admin/events/${eventId}/ticketing`);
    assert.equal(t2.json.phases[1].state, 'closed');
  });

  test('every ticketing change is audited', async () => {
    const r = await call('GET', `/admin/audit?event_id=${eventId}&limit=200`);
    const actions = new Set(r.json.entries.map((e: any) => e.action));
    for (const a of ['phase.create', 'option.create', 'option.update', 'option.delete', 'phase.update', 'fees.changed', 'ticketing.settings_changed', 'booking.manual_create', 'phase.auto_opened']) {
      assert.ok(actions.has(a), `missing ${a}`);
    }
    const priceChange = r.json.entries.find((e: any) => e.action === 'option.update' && e.details.changes.pricePaise?.to === 250000);
    assert.deepEqual(priceChange.details.changes.pricePaise, { from: 180000, to: 250000 });
    assert.equal(r.json.entries.find((e: any) => e.action === 'phase.auto_opened').actorUserId, null, 'system action');
  });
});

describe('partner access', () => {
  before(async () => {
    await call('POST', `/admin/events/${eventId}/staff/invitations`, { email: PARTNER, role: 'partner' });
    partner = await h.staffLogin(PARTNER);
  });

  test('can view ticketing and stats, but cannot change content, tickets or fees', async () => {
    assert.equal((await call('GET', `/admin/events/${eventId}/ticketing`, undefined, partner)).status, 200);
    const stats = await call('GET', `/admin/events/${eventId}/stats`, undefined, partner);
    assert.equal(stats.status, 200);
    assert.ok(stats.json.stats.total_revenue > 0);
    for (const [m, p, body] of [
      ['PATCH', `/admin/events/${eventId}`, { lineup: [] }],
      ['PATCH', `/admin/events/${eventId}`, { capacity: 100 }],
      ['PATCH', `/admin/events/${eventId}`, { feeType: 'none' }],
      ['POST', `/admin/events/${eventId}/phases`, { name: 'x' }],
      ['PATCH', `/admin/options/${single}`, { pricePaise: 1 }],
      ['DELETE', `/admin/phases/${phase2}`, undefined],
      ['POST', `/admin/events/${eventId}/bookings`, { email: 'a@b.test', payment_mode: 'cash', items: [{ option_id: single, passes: 1 }] }],
      ['POST', `/admin/events/${eventId}/sets`, { title: 'x' }],
      ['GET', `/admin/events/${eventId}/notify`, undefined],
    ] as const) {
      const r = await call(m, p, body, partner);
      assert.equal(r.status, 403, `${m} ${p} ${JSON.stringify(body)} → ${r.status}`);
    }
  });

  test('cannot fetch a ticket QR', async () => {
    const [t] = (await h.pg.db.query<{ id: string }>(`SELECT id FROM tickets WHERE event_id = $1 AND booking_status = 'confirmed' LIMIT 1`, [eventId])).rows;
    assert.equal((await call('GET', `/admin/tickets/${t.id}/qr`, undefined, partner)).status, 403);
  });

  test('bookings: names and quantities only; export likewise', async () => {
    const r = await call('GET', `/admin/events/${eventId}/bookings`, undefined, partner);
    assert.equal(r.json.level, 'limited');
    for (const b of r.json.bookings) assert.deepEqual(Object.keys(b).sort(), ['admitted', 'id', 'lines', 'name', 'people']);
    assert.ok(!/@|\+91|total|paymentMode|Paise/i.test(r.text));
    const csv = await call('GET', `/admin/events/${eventId}/bookings/export`, undefined, partner);
    assert.equal(csv.text.split('\n')[0], '"Name","Ticket option","Passes","People","Admitted"');
    assert.ok(!/@customer\.test/.test(csv.text));
  });

  test('admin sees full bookings and the notify list', async () => {
    const r = await call('GET', `/admin/events/${eventId}/bookings`);
    assert.equal(r.json.level, 'full');
    assert.ok(r.json.bookings.some((b: any) => b.email === 'walkin@customer.test' && b.totalPaise === 857790));
    assert.equal((await call('GET', `/admin/events/${eventId}/notify`)).status, 200);
  });
});

describe('past events sets', () => {
  test('create, publish, reorder, delete', async () => {
    const a = await call('POST', `/admin/events/${eventId}/sets`, { title: 'Closing set', artist: 'DJ One', youtubeUrl: 'https://youtube.com/watch?v=1', durationSeconds: 3600 });
    const b = await call('POST', `/admin/events/${eventId}/sets`, { title: 'Opening set' });
    assert.equal(a.status, 201, a.text);
    assert.equal((await call('PATCH', `/admin/sets/${a.json.set.id}`, { isPublished: true, sortOrder: 5 })).status, 200);
    const list = await call('GET', `/admin/events/${eventId}/sets`);
    assert.deepEqual(list.json.sets.map((s: any) => s.title), ['Opening set', 'Closing set']);
    assert.equal((await call('POST', `/admin/events/${eventId}/sets`, { title: 'x', youtubeUrl: 'javascript:1' })).status, 400);
    assert.equal((await call('DELETE', `/admin/sets/${b.json.set.id}`)).status, 200);
  });
});

describe('old checkout bridge (stage A)', () => {
  test('a dev-confirmed ticket from the old flow appears as a confirmed order', async () => {
    await h.pg.db.query(
      `INSERT INTO event_allowlist (event_id, user_id, ticket_price, payment_mode) VALUES ($1, $2, 175000, 'razorpay')`,
      [eventId, CUSTOMER_ID]
    );
    const token = jwt.sign({ user_id: CUSTOMER_ID, token_version: 0 }, 'test-jwt-secret', { audience: 'hmo-customer', expiresIn: '1h' });
    const r = await h.call('POST', '/tickets/dev-confirm', { token, body: { event_id: eventId } });
    assert.equal(r.status, 200, r.text);
    // The bridge runs right after the response; give it a moment.
    let rows: any[] = [];
    for (let i = 0; i < 20 && rows.length === 0; i++) {
      rows = (await h.pg.db.query<any>(`SELECT o.status, o.total_paise, oi.option_name FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.id = $1`, [r.json.ticket_id])).rows;
      if (rows.length === 0) await new Promise((res) => setTimeout(res, 50));
    }
    assert.deepEqual(rows, [{ status: 'confirmed', total_paise: 175000, option_name: 'Entry before 6 PM' }]);
  });
});
