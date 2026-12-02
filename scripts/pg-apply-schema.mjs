// schema.pg.sql 을 Supabase(Postgres)에 적용한다. 이미 있는 테이블·인덱스는 건너뛴다.
// 실행: node scripts/pg-apply-schema.mjs   (.dev.vars 의 DATABASE_URL 사용, 또는 환경변수 DATABASE_URL)
import fs from 'node:fs';
import postgres from 'postgres';
import { databaseUrl } from './pg-env.mjs';

const sql = postgres(databaseUrl(), { max: 1, ssl: 'require', onnotice: () => {} });
try {
  await sql.unsafe(fs.readFileSync(new URL('../schema.pg.sql', import.meta.url), 'utf8'));
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = current_schema()`;
  console.log(`스키마 적용 완료 - ${await sql`SELECT current_schema() AS s`.then((r) => r[0].s)} 테이블 ${n}개`);
} finally {
  await sql.end();
}
