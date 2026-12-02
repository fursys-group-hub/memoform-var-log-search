// Supabase(PostgreSQL) 연결 - 기존 라우트 코드가 쓰던 D1 API(prepare/bind/first/all/run/batch)를 그대로
// 흉내 내는 얇은 어댑터. 라우트 쪽 SQL은 '?' 자리표시자를 그대로 쓰고, 여기서 $1, $2 ... 로 바꿔 보낸다.
//
// 연결 정책(Supabase 안내: 이 DB 사용자로 붙는 모든 연결 합계 최대 5개, 앱은 4개 이하):
//  - 요청 하나당 연결 1개(max: 1)만 쓰고, 첫 쿼리 때 열어서 응답이 끝나면 닫는다.
//  - 동시 요청이 몰려 연결 수 초과 오류가 나면 잠깐 기다렸다 다시 시도한다.
// TLS: Supabase 자체 CA 인증서 때문에 Workers 내장 TLS를 못 쓰므로 pgTlsSocket.js 참고.
import postgres from 'postgres';
import { tlsPgSocket, SUPABASE_ROOT_CA } from './pgTlsSocket.js';

const RETRY_DELAYS_MS = [150, 300, 500, 800, 1200, 1600, 2000, 2500];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 연결 수 초과: Postgres 자체(53300 too many connections for role) 또는
// Supabase 풀러(Supavisor)의 "(EMAXCONNSESSION) max clients reached in session mode"
function isConnLimitError(e) {
  return e?.code === '53300' || /EMAXCONNSESSION|max clients reached/i.test(e?.message || '');
}

async function withConnRetry(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!isConnLimitError(e) || attempt >= RETRY_DELAYS_MS.length) throw e;
      await sleep(RETRY_DELAYS_MS[attempt] + Math.floor(Math.random() * 100));
    }
  }
}

// SQLite 문법을 Postgres로: '?' -> $n (문자열/식별자 따옴표 안은 건드리지 않음), LIKE -> ILIKE
// (SQLite의 LIKE는 영문 대소문자를 구분하지 않으므로 동작을 맞춘다).
const translated = new Map();
export function translateSql(sql) {
  const cached = translated.get(sql);
  if (cached) return cached;
  let out = '';
  let n = 0;
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === '?') { out += '$' + (++n); continue; }
    if ((ch === 'L' || ch === 'l') && /^like\b/i.test(sql.slice(i, i + 5)) && !/[\w]/.test(sql[i - 1] || ' ')) {
      out += 'ILIKE';
      i += 3;
      continue;
    }
    out += ch;
  }
  translated.set(sql, out);
  return out;
}

function normalizeParam(v) {
  if (v === undefined) return null;
  if (v === true) return 1;
  if (v === false) return 0;
  return v;
}

const isInsert = (sql) => /^\s*INSERT\b/i.test(sql);
const hasReturning = (sql) => /\bRETURNING\b/i.test(sql);

class PgStatement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    return new PgStatement(this.db, this.sql, params.map(normalizeParam));
  }
  // INSERT는 D1의 meta.last_row_id를 돌려주기 위해 RETURNING * 를 붙인다.
  text() {
    const q = translateSql(this.sql);
    return isInsert(q) && !hasReturning(q) ? `${q} RETURNING *` : q;
  }
  async execOn(sql) {
    const rows = await sql.unsafe(this.text(), this.params, { prepare: true });
    return toD1Result(rows, isInsert(this.sql));
  }
  async all() {
    return this.db.run((sql) => this.execOn(sql));
  }
  async run() {
    return this.all();
  }
  async first(column) {
    const r = await this.all();
    const row = r.results[0] ?? null;
    if (column) return row ? row[column] ?? null : null;
    return row;
  }
}

function toD1Result(rows, insert) {
  const results = Array.from(rows);
  const lastId = insert && results.length ? results[results.length - 1].id ?? null : null;
  return {
    success: true,
    results,
    meta: { changes: rows.count ?? results.length, last_row_id: lastId },
  };
}

const COMMON_OPTIONS = {
  prepare: true,
  fetch_types: false,
  connect_timeout: 15,
  // COUNT/SUM 등 bigint·numeric 결과를 D1처럼 숫자로 받는다.
  types: {
    bigint: { to: 20, from: [20], serialize: (x) => String(x), parse: (x) => Number(x) },
    numeric: { to: 1700, from: [1700], serialize: (x) => String(x), parse: (x) => Number(x) },
  },
};

// Cloudflare Workers: 요청마다 연결 1개, TLS는 pgTlsSocket.js(JS TLS)로 직접 맺는다.
function workersClient(url, transport) {
  const { hostname, port } = new URL(url);
  return postgres(url, {
    ...COMMON_OPTIONS,
    max: 1,
    idle_timeout: 5,
    ssl: false,
    socket: async () => tlsPgSocket(hostname, await transport(hostname, Number(port) || 5432)),
  });
}

// Node(사내 서버): 프로세스 전체가 연결 풀 하나를 함께 쓴다. 재배포 때 옛·새 컨테이너가 잠깐 겹쳐도
// 합계 4개 이하가 되도록 컨테이너당 최대 2개. TLS는 Node 내장 TLS + Supabase 루트 인증서로 검증.
export const NODE_POOL_MAX = 2;
const nodePools = new Map();
function nodeClient(url) {
  let pool = nodePools.get(url);
  if (!pool) {
    pool = postgres(url, {
      ...COMMON_OPTIONS,
      max: NODE_POOL_MAX,
      idle_timeout: 30,
      max_lifetime: 60 * 30,
      ssl: { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true },
    });
    nodePools.set(url, pool);
  }
  return pool;
}

export async function closeNodePools() {
  await Promise.all([...nodePools.values()].map((p) => p.end({ timeout: 5 }).catch(() => {})));
  nodePools.clear();
}

class PgDatabase {
  constructor(url, { transport } = {}) {
    this.url = url;
    this.transport = transport;
    this.shared = !transport; // Node 공유 풀이면 요청 끝에 닫지 않는다
    this.sql = null;
  }
  client() {
    if (!this.sql) {
      if (!this.url) throw new Error('DATABASE_URL이 설정되지 않았습니다.');
      this.sql = this.transport ? workersClient(this.url, this.transport) : nodeClient(this.url);
    }
    return this.sql;
  }
  run(fn) {
    return withConnRetry(() => fn(this.client()));
  }
  prepare(sql) {
    return new PgStatement(this, sql);
  }
  // D1 batch와 같이 전부 성공하거나 전부 취소(트랜잭션).
  async batch(statements) {
    return withConnRetry(() =>
      this.client().begin(async (tx) => {
        const out = [];
        for (const st of statements) out.push(await st.execOn(tx));
        return out;
      })
    );
  }
  async close() {
    if (this.sql && !this.shared) {
      const s = this.sql;
      this.sql = null;
      await s.end({ timeout: 2 }).catch(() => {});
    }
  }
}

// options.transport 가 있으면 Workers 방식(그 함수로 암호화 없는 TCP를 연다), 없으면 Node 공유 풀.
export function createDb(url, options = {}) {
  return new PgDatabase(url, options);
}
