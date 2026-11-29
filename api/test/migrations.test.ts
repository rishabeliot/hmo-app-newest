/**
 * Migration safety tests (PGlite). Verifies the repaired history:
 *  1. builds the full schema on an empty database;
 *  2. is a no-op baseline + correct backfill on a database that already has the
 *     legacy (pre-Drizzle-tracking) schema and data, like Neon production/utkarsh-dev;
 *  3. is idempotent (second run applies nothing);
 *  4. refuses to run on a partially created schema.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { startPglite } from './helpers/pglite';

const ROOT = path.resolve(__dirname, '../..');

// Must be async: PGlite is served from this process, so a sync exec would deadlock it.
async function migrate(url: string): Promise<string> {
  const { stdout } = await promisify(execFile)('npx', ['drizzle-kit', 'migrate'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
  });
  return stdout;
}

/** The legacy schema exactly as it exists on Neon today (the baseline's inner DDL). */
function legacyDdl(): string {
  const sql = fs.readFileSync(path.join(ROOT, 'infra/migrations/0000_baseline.sql'), 'utf8');
  const start = sql.indexOf('CREATE TYPE');
  const end = sql.lastIndexOf('END\n$baseline$');
  return sql.slice(start, end);
}

test('fresh database: full schema is created', async () => {
  const pg = await startPglite();
  try {
    await migrate(pg.url);
    const { rows } = await pg.db.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1`
    );
    assert.deepEqual(rows.map((r) => r.tablename), [
      'audit_log', 'event_allowlist', 'event_sets', 'event_staff', 'events', 'notify_signups',
      'order_items', 'orders', 'staff_invitations', 'ticket_admissions', 'ticket_options',
      'ticket_phases', 'tickets', 'users', 'waitlist',
    ]);
    const applied = await pg.db.query(`SELECT count(*)::int n FROM drizzle.__drizzle_migrations`);
    assert.equal((applied.rows[0] as { n: number }).n, 3);
  } finally {
    await pg.stop();
  }
});

test('legacy database: baseline is a no-op, data preserved and backfilled, idempotent', async () => {
  const pg = await startPglite();
  try {
    await pg.db.exec(legacyDdl());
    await pg.db.exec(`
      INSERT INTO users (id, email, is_admin) VALUES
        ('00000000-0000-0000-0000-00000000000a', 'admin@example.test', true),
        ('00000000-0000-0000-0000-00000000000b', 'customer@example.test', false);
      INSERT INTO events (id, title, event_date, is_upcoming, default_ticket_price, youtube_url, confirmation_image_url) VALUES
        ('00000000-0000-0000-0000-0000000000e1', 'Legacy event', now(), true, 180000, NULL, 'https://img.test/c.png'),
        ('00000000-0000-0000-0000-0000000000e2', 'Legacy event', now() - interval '90 days', false, 150000, 'https://youtube.com/watch?v=x', NULL);
      INSERT INTO waitlist (event_id, name, email) VALUES
        ('00000000-0000-0000-0000-0000000000e1', 'W One', 'Dup@Example.test'),
        ('00000000-0000-0000-0000-0000000000e1', 'W One again', 'dup@example.test'),
        ('00000000-0000-0000-0000-0000000000e1', 'No Email', NULL),
        (NULL, 'General', 'general@example.test');
      INSERT INTO event_allowlist (event_id, user_id, ticket_price, payment_mode, booking_status) VALUES
        ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000b', 175000, 'razorpay', 'Booked'),
        ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000a', 0, 'cash_div', 'invited');
      INSERT INTO tickets (id, event_id, user_id, booking_status, entry_status) VALUES
        ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000b', 'confirmed', 'admitted'),
        ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000a', 'confirmed', 'not_entered');
    `);

    const out = await migrate(pg.url);
    assert.match(out, /migrations applied successfully/i);

    const users = await pg.db.query<{ email: string; platform_role: string; is_admin: boolean; token_version: number }>(
      `SELECT email, platform_role, is_admin, token_version FROM users ORDER BY email`
    );
    assert.deepEqual(users.rows, [
      { email: 'admin@example.test', platform_role: 'hmo_admin', is_admin: true, token_version: 0 },
      { email: 'customer@example.test', platform_role: 'user', is_admin: false, token_version: 0 },
    ]);

    const tickets = await pg.db.query<{ entry_status: string; quantity: number; admitted_count: number }>(
      `SELECT entry_status, quantity, admitted_count FROM tickets ORDER BY entry_status`
    );
    assert.deepEqual(tickets.rows, [
      { entry_status: 'not_entered', quantity: 1, admitted_count: 0 },
      { entry_status: 'admitted', quantity: 1, admitted_count: 1 },
    ]);

    const allow = await pg.db.query<{ ticket_quantity: number; booking_status: string }>(
      `SELECT ticket_quantity, booking_status FROM event_allowlist ORDER BY booking_status`
    );
    assert.deepEqual(allow.rows, [{ ticket_quantity: 1, booking_status: 'Booked' }, { ticket_quantity: 1, booking_status: 'invited' }]);

    // ── 0002 carry-over ──
    const evs = await pg.db.query(
      `SELECT title, slug, status, is_featured, ticket_visual_url FROM events ORDER BY event_date DESC`
    );
    assert.deepEqual(evs.rows, [
      // same title: the earlier-created (then lower id) event keeps the plain slug
      { title: 'Legacy event', slug: 'legacy-event', status: 'published', is_featured: true, ticket_visual_url: 'https://img.test/c.png' },
      { title: 'Legacy event', slug: 'legacy-event-2', status: 'ended', is_featured: false, ticket_visual_url: null },
    ]);
    const opts = await pg.db.query(
      `SELECT e.slug, p.name AS phase, p.status AS phase_status, o.name, o.people_per_pass, o.price_paise, o.quantity
       FROM ticket_options o JOIN ticket_phases p ON p.id = o.phase_id JOIN events e ON e.id = o.event_id ORDER BY e.slug`
    );
    assert.deepEqual(opts.rows, [
      { slug: 'legacy-event', phase: 'Phase 1', phase_status: 'open', name: 'Standard', people_per_pass: 1, price_paise: 180000, quantity: null },
      { slug: 'legacy-event-2', phase: 'Phase 1', phase_status: 'closed', name: 'Standard', people_per_pass: 1, price_paise: 150000, quantity: null },
    ]);
    const ords = await pg.db.query(
      `SELECT o.status, o.source, o.payment_mode, o.total_paise, oi.passes, oi.people_per_pass, oi.unit_price_paise,
              t.order_id = o.id AS linked, t.ticket_option_id = oi.ticket_option_id AS option_linked
       FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN tickets t ON t.order_item_id = oi.id ORDER BY o.payment_mode`
    );
    assert.deepEqual(ords.rows, [
      // admin's ticket: allowlist price 0, cash_div → cash, manual
      { status: 'confirmed', source: 'manual', payment_mode: 'cash', total_paise: 0, passes: 1, people_per_pass: 1, unit_price_paise: 0, linked: true, option_linked: true },
      // customer: price actually charged (175000), not the default (180000)
      { status: 'confirmed', source: 'online', payment_mode: 'razorpay', total_paise: 175000, passes: 1, people_per_pass: 1, unit_price_paise: 175000, linked: true, option_linked: true },
    ]);
    const sets = await pg.db.query(`SELECT title, youtube_url, is_published FROM event_sets`);
    assert.deepEqual(sets.rows, [{ title: 'Legacy event', youtube_url: 'https://youtube.com/watch?v=x', is_published: true }]);
    const notify = await pg.db.query(`SELECT email, name FROM notify_signups`);
    assert.deepEqual(notify.rows, [{ email: 'dup@example.test', name: 'W One' }], 'deduped, lower-cased; no-email and general rows skipped');
    // Only one featured event allowed.
    await assert.rejects(pg.db.query(`UPDATE events SET is_featured = true`), /events_one_featured_uq/);

    // Over-admission is impossible at the database level.
    await assert.rejects(
      pg.db.query(`UPDATE tickets SET admitted_count = 2 WHERE entry_status = 'admitted'`),
      /tickets_admitted_count_range/
    );

    // Second run applies nothing and changes nothing.
    await migrate(pg.url);
    const applied = await pg.db.query(`SELECT count(*)::int n FROM drizzle.__drizzle_migrations`);
    assert.equal((applied.rows[0] as { n: number }).n, 3);
  } finally {
    await pg.stop();
  }
});

test('partially created schema: baseline refuses to continue', async () => {
  const pg = await startPglite();
  try {
    await pg.db.exec(`CREATE TABLE users (id uuid PRIMARY KEY)`);
    await assert.rejects(migrate(pg.url));
    const { rows } = await pg.db.query(`SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'`);
    assert.equal((rows[0] as { n: number }).n, 1, 'nothing else was created');
  } finally {
    await pg.stop();
  }
});
