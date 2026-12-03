/**
 * Runs the real migration on PGlite (Postgres compiled to WASM) with a small stand-in for
 * Supabase's auth schema, and checks the security rules: who can read, who can write, conflicts.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const migrations = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(dir + f, 'utf8'));

const AUTH_STUB = `
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), '') $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  create publication supabase_realtime;
`;

const USERS = {
  owner: { id: '00000000-0000-0000-0000-000000000001', email: 'owner@example.com' },
  editor: { id: '00000000-0000-0000-0000-000000000002', email: 'editor@example.com' },
  stranger: { id: '00000000-0000-0000-0000-000000000003', email: 'stranger@example.com' },
};
type Who = keyof typeof USERS | 'anon';

let db: PGlite;

/** Run one statement as a logged-in user (or anonymous), like PostgREST does. */
async function as<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
  const u = who === 'anon' ? { id: '', email: '' } : USERS[who];
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.email', $2, false)`, [u.id, u.email]);
  await db.exec(`set role ${who === 'anon' ? 'anon' : 'authenticated'}`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

let unit: string;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(AUTH_STUB);
  for (const m of migrations) await db.exec(m);
  for (const u of Object.values(USERS)) await db.query('insert into auth.users values ($1, $2)', [u.id, u.email]);
  unit = (await as<{ create_unit: string }>('owner', `select public.create_unit('פלוגה ד')`))[0].create_unit;
});

describe('units and members', () => {
  it('makes the creator the owner', async () => {
    expect(await as('owner', 'select unit_name, role from public.join_my_units()')).toEqual([{ unit_name: 'פלוגה ד', role: 'owner' }]);
  });

  it('links an invitation when the invited editor first logs in', async () => {
    await as('owner', 'select public.invite_member($1, $2)', [unit, '  Editor@Example.com ']);
    expect(await as('editor', 'select unit_name, role from public.join_my_units()')).toEqual([{ unit_name: 'פלוגה ד', role: 'editor' }]);
    const members = await as<{ email: string; user_id: string | null }>('editor', 'select email, user_id from public.unit_members order by email');
    expect(members).toEqual([
      { email: 'editor@example.com', user_id: USERS.editor.id },
      { email: 'owner@example.com', user_id: USERS.owner.id },
    ]);
  });

  it('does not let a stranger see or join the unit', async () => {
    expect(await as('stranger', 'select * from public.join_my_units()')).toEqual([]);
    expect(await as('stranger', 'select * from public.units')).toEqual([]);
    expect(await as('stranger', 'select * from public.unit_members')).toEqual([]);
    await expect(as('stranger', 'select public.invite_member($1, $2)', [unit, 'x@example.com'])).rejects.toThrow(/not a member/);
  });

  it('lets only the owner remove members, never the owner', async () => {
    await as('owner', 'select public.invite_member($1, $2)', [unit, 'temp@example.com']);
    await expect(as('editor', 'select public.remove_member($1, $2)', [unit, 'temp@example.com'])).rejects.toThrow(/only the owner/);
    await as('owner', 'select public.remove_member($1, $2)', [unit, 'owner@example.com']);
    await as('owner', 'select public.remove_member($1, $2)', [unit, 'temp@example.com']);
    const emails = (await as<{ email: string }>('owner', 'select email from public.unit_members order by email')).map((r) => r.email);
    expect(emails).toEqual(['editor@example.com', 'owner@example.com']);
  });

  it('rejects anonymous callers', async () => {
    await expect(as('anon', `select public.create_unit('x')`)).rejects.toThrow(/permission denied/);
    await expect(as('anon', 'select * from public.docs')).rejects.toThrow(/permission denied/);
  });
});

describe('docs', () => {
  const push = (who: Who, docs: unknown[]) =>
    as<{ push_docs: { applied: Array<{ kind: string; id: string; rev: number; seq: number }>; conflicts: Array<{ id: string; rev: number; data: unknown }> } }>(
      who,
      'select public.push_docs($1, $2::jsonb)',
      [unit, JSON.stringify(docs)],
    ).then((r) => r[0].push_docs);

  it('writes through push_docs and reads back in seq order', async () => {
    const res = await push('owner', [
      { kind: 'soldier', id: 's1', data: { firstName: 'יוסף' } },
      { kind: 'task', id: 't1', data: { name: 'ש.ג.' } },
    ]);
    expect(res.applied.map((a) => [a.kind, a.id, a.rev])).toEqual([['soldier', 's1', 1], ['task', 't1', 1]]);
    expect(res.applied[1].seq).toBeGreaterThan(res.applied[0].seq);
    const rows = await as<{ id: string; data: unknown }>('editor', 'select id, data from public.docs where seq > 0 order by seq');
    expect(rows).toEqual([{ id: 's1', data: { firstName: 'יוסף' } }, { id: 't1', data: { name: 'ש.ג.' } }]);
  });

  it('blocks direct writes and outsiders', async () => {
    await expect(as('owner', `insert into public.docs (unit_id, kind, id, data) values ($1, 'task', 'x', '{}')`, [unit])).rejects.toThrow(/permission denied/);
    await expect(as('owner', `update public.docs set data = '{}'`)).rejects.toThrow(/permission denied/);
    await expect(as('owner', `delete from public.docs`)).rejects.toThrow(/permission denied/);
    await expect(push('stranger', [{ kind: 'task', id: 'x', data: {} }])).rejects.toThrow(/not a member/);
    expect(await as('stranger', 'select * from public.docs')).toEqual([]);
  });

  it('is last-write-wins for ordinary records and keeps tombstones', async () => {
    await push('editor', [{ kind: 'soldier', id: 's1', data: { firstName: 'יוסי' }, base_rev: 0 }]);
    const del = await push('owner', [{ kind: 'task', id: 't1', deleted: true, base_rev: 1 }]);
    expect(del.applied[0].rev).toBe(2);
    const rows = await as<{ id: string; data: unknown; deleted: boolean; rev: number }>('owner', 'select id, data, deleted, rev from public.docs order by id');
    expect(rows).toEqual([
      { id: 's1', data: { firstName: 'יוסי' }, deleted: false, rev: 2 },
      { id: 't1', data: null, deleted: true, rev: 2 },
    ]);
  });

  it('returns a conflict instead of overwriting a schedule edited elsewhere', async () => {
    const first = await push('owner', [{ kind: 'schedule', id: '2026-12-07', data: { v: 'owner' }, base_rev: null }]);
    expect(first.applied[0].rev).toBe(1);
    await push('editor', [{ kind: 'schedule', id: '2026-12-07', data: { v: 'editor' }, base_rev: 1 }]);
    const stale = await push('owner', [{ kind: 'schedule', id: '2026-12-07', data: { v: 'owner again' }, base_rev: 1 }]);
    expect(stale.applied).toEqual([]);
    expect(stale.conflicts).toEqual([expect.objectContaining({ id: '2026-12-07', rev: 2, data: { v: 'editor' } })]);
  });

  it('rejects oversized batches and unknown kinds', async () => {
    await expect(push('owner', Array.from({ length: 501 }, (_, i) => ({ kind: 'task', id: `t${i}`, data: {} })))).rejects.toThrow(/at most 500/);
    await expect(push('owner', [{ kind: 'secrets', id: 'x', data: {} }])).rejects.toThrow(/check constraint/);
  });
});

describe('assistant quota', () => {
  it('counts calls per unit and day, members only', async () => {
    expect(await as('owner', 'select public.ai_take_quota($1, 2) as ok', [unit])).toEqual([{ ok: true }]);
    expect(await as('editor', 'select public.ai_take_quota($1, 2) as ok', [unit])).toEqual([{ ok: true }]);
    expect(await as('owner', 'select public.ai_take_quota($1, 2) as ok', [unit])).toEqual([{ ok: false }]);
    await expect(as('stranger', 'select public.ai_take_quota($1)', [unit])).rejects.toThrow(/not a member/);
    await expect(as('owner', 'select * from public.ai_usage')).rejects.toThrow(/permission denied/);
    // the project-wide cap stops every unit once reached (3 calls counted so far today)
    expect(await as('owner', 'select public.ai_take_quota($1, 100, 3) as ok', [unit])).toEqual([{ ok: false }]);
  });
});
