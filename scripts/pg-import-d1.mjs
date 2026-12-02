// D1 내보내기 파일(wrangler d1 export DB --remote --output=d1.sql)을 Supabase(Postgres)로 옮긴다.
// 실행: node scripts/pg-import-d1.mjs <d1.sql> [--replace]
//  - 대상 테이블이 비어 있어야 한다. --replace 를 주면 대상 테이블을 모두 비운 뒤(TRUNCATE) 넣는다.
//  - 한 트랜잭션으로 넣으므로 중간에 실패하면 아무것도 바뀌지 않는다.
//  - 다 넣은 뒤 id 자동번호를 각 테이블 최댓값 다음부터 이어지게 맞추고, 테이블별 행 수를 D1과 비교한다.
// 주의: 덤프에는 실제 배합 데이터가 들어 있으므로 저장소 밖(임시 폴더)에 두고 쓴 뒤 지운다.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';
import { databaseUrl } from './pg-env.mjs';

const [dumpPath, flag] = process.argv.slice(2);
if (!dumpPath) {
  console.error('사용법: node scripts/pg-import-d1.mjs <d1.sql> [--replace]');
  process.exit(1);
}
const replace = flag === '--replace';

const lite = new DatabaseSync(':memory:');
lite.exec(fs.readFileSync(dumpPath, 'utf8'));
const liteTables = new Set(
  lite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all().map((r) => r.name)
);

const sql = postgres(databaseUrl(), { max: 1, ssl: 'require', onnotice: () => {} });
try {
  // 외래키 순서(참조되는 테이블 먼저)로 정렬된 대상 테이블 목록
  const pgTables = await sql`
    SELECT c.relname AS name,
      COALESCE(array_agg(DISTINCT r.relname) FILTER (WHERE r.relname IS NOT NULL AND r.relname <> c.relname), '{}') AS refs
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
    LEFT JOIN pg_constraint k ON k.conrelid = c.oid AND k.contype = 'f'
    LEFT JOIN pg_class r ON r.oid = k.confrelid
    WHERE c.relkind = 'r'
    GROUP BY c.relname`;
  const order = [];
  const done = new Set();
  while (order.length < pgTables.length) {
    const before = order.length;
    for (const t of pgTables) if (!done.has(t.name) && t.refs.every((r) => done.has(r))) { order.push(t.name); done.add(t.name); }
    if (order.length === before) throw new Error('외래키 순환');
  }
  const missing = [...liteTables].filter((t) => !done.has(t));
  if (missing.length) throw new Error(`Postgres에 없는 테이블: ${missing.join(', ')} (schema.pg.sql 먼저 적용)`);

  const report = [];
  await sql.begin(async (tx) => {
    if (replace) {
      await tx.unsafe(`TRUNCATE ${order.join(', ')} RESTART IDENTITY CASCADE`);
    } else {
      for (const t of order) {
        const [{ n }] = await tx.unsafe(`SELECT count(*)::int AS n FROM ${t}`);
        if (n) throw new Error(`${t} 테이블이 비어 있지 않습니다 (--replace 로 덮어쓰기)`);
      }
    }
    for (const t of order) {
      if (!liteTables.has(t)) { report.push([t, 0, 0]); continue; }
      const cols = (await tx`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ${t}`)
        .map((r) => r.column_name);
      const rows = lite.prepare(`SELECT * FROM "${t}"`).all();
      const liteCols = rows.length ? Object.keys(rows[0]) : [];
      const extra = liteCols.filter((c) => !cols.includes(c));
      if (extra.length) throw new Error(`${t}: Postgres에 없는 열 ${extra.join(', ')}`);
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500).map((r) => ({ ...r }));
        await tx`INSERT INTO ${tx(t)} ${tx(chunk, liteCols)}`;
      }
      if (cols.includes('id')) {
        const [{ ident }] = await tx`SELECT pg_get_serial_sequence(${t}, 'id') AS ident`;
        if (ident) await tx.unsafe(`SELECT setval('${ident}', COALESCE((SELECT max(id) FROM ${t}), 0) + 1, false)`);
      }
      const [{ n }] = await tx.unsafe(`SELECT count(*)::int AS n FROM ${t}`);
      report.push([t, rows.length, n]);
    }
    const bad = report.filter(([, a, b]) => a !== b);
    if (bad.length) throw new Error(`행 수 불일치: ${bad.map((r) => r.join(' ')).join('; ')}`);
  });
  for (const [t, a] of report) console.log(`${t.padEnd(32)} ${a}`);
  console.log(`완료: 테이블 ${report.length}개, 행 ${report.reduce((s, r) => s + r[1], 0)}개`);
} finally {
  await sql.end();
}
