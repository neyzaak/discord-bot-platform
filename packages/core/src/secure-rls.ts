/**
 * Tutup akses publik Supabase (advisor: rls_disabled_in_public /
 * sensitive_columns_exposed).
 *
 * - Enable Row-Level Security di semua tabel schema `public` (tanpa policy =
 *   tolak semua untuk anon/authenticated).
 * - Cabut semua hak `anon` / `authenticated` atas tabel & sequence di `public`.
 * - Cabut default privileges supaya tabel baru dari `db:push` tidak otomatis
 *   terbuka lagi. Tetap jalankan `pnpm db:secure` setelah `db:push`.
 *
 * Aman untuk backend: `DATABASE_URL` memakai role pemilik tabel (`postgres`),
 * yang tetap bisa membaca/menulis karena RLS hanya di-ENABLE, tidak di-FORCE.
 * Tidak ada kode yang memakai Supabase REST / anon key.
 *
 * Jalankan: pnpm db:secure
 */
import pg from 'pg';
import { env } from './env';

const PUBLIC_ROLES = ['anon', 'authenticated'] as const;

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

async function main(): Promise<void> {
  const client = new pg.Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    // 1) Enable RLS on every table in public.
    const { rows: tables } = await client.query<{ relname: string }>(
      `select c.relname
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
        order by c.relname`,
    );
    for (const { relname } of tables) {
      await client.query(`alter table "public".${quoteIdent(relname)} enable row level security`);
    }
    console.log(`RLS aktif di ${tables.length} tabel public`);

    // 2) Revoke anon/authenticated grants (current + future objects).
    const { rows: roles } = await client.query<{ rolname: string }>(
      `select rolname from pg_roles where rolname = any($1::text[])`,
      [PUBLIC_ROLES],
    );
    for (const { rolname } of roles) {
      const role = quoteIdent(rolname);
      await client.query(`revoke all on all tables in schema public from ${role}`);
      await client.query(`revoke all on all sequences in schema public from ${role}`);
      await client.query(`alter default privileges in schema public revoke all on tables from ${role}`);
      await client.query(`alter default privileges in schema public revoke all on sequences from ${role}`);
    }
    console.log(`Hak ${roles.map((r) => r.rolname).join('/')} dicabut + default privileges dibersihkan`);

    // 3) Verify: every public table must have RLS enabled and zero grants to anon/authenticated.
    const { rows: insecure } = await client.query<{ relname: string }>(
      `select c.relname
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`,
    );
    const { rows: grants } = await client.query<{ grantee: string; count: string }>(
      `select grantee, count(*)::text as count
         from information_schema.role_table_grants
        where table_schema = 'public' and grantee = any($1::text[])
        group by grantee`,
      [PUBLIC_ROLES],
    );
    if (insecure.length || grants.length) {
      throw new Error(
        `verifikasi gagal: rls_off=${insecure.map((r) => r.relname).join(',') || '-'} ` +
        `grants=${grants.map((g) => `${g.grantee}:${g.count}`).join(',') || '-'}`,
      );
    }
    console.log('verifikasi OK: semua tabel public RLS=on, grant anon/authenticated=0');
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
