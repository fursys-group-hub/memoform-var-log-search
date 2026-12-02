# FoamNote

메모리폼 배합·생산변수·품질검사 기록/검색 웹앱 (Cloudflare Pages + Functions + Supabase PostgreSQL)

## 보안 원칙 (필독)
배합 레시피와 액비는 대외비입니다.
- 실제 배합량/액비 값을 소스코드, 시드 데이터, 주석, 커밋 메시지, 로그에 절대 남기지 않습니다.
- 원료명/배합량은 배포된 앱에서 사용자가 직접 입력해 DB(Supabase의 FoamNote 전용 스키마)에만 저장합니다.
- DB 접속 문자열(`DATABASE_URL`)은 `.dev.vars`(git 제외)와 Cloudflare 비밀값에만 둡니다.
- 테스트 시에도 실제 배합값과 무관한 임의 데이터를 사용합니다.

## 구조
- `functions/` — Cloudflare Pages Functions (Hono), `/api/*`
- `functions/lib/pgdb.js` — Postgres 연결. 라우트는 D1과 같은 `prepare/bind/first/all/run/batch` 형태로 쓰고,
  여기서 `?` → `$n`, `LIKE` → `ILIKE` 로 바꿔 보낸다. `batch`는 트랜잭션.
- `client/` — React + Vite 프론트엔드
- `schema.pg.sql` — Postgres 스키마 (운영 D1 구조를 옮긴 것, 문자열은 `COLLATE "C"`)
- `schema.sql`, `migrations/` — 예전 D1용 (참고용으로만 남김)

## DB 연결 제한
Supabase 안내에 따라 이 DB 사용자의 연결은 앱·DB Studio 등을 합쳐 최대 5개입니다.
앱은 요청 하나당 연결 1개만 쓰고 응답 후 닫으며, 연결 수 초과 오류가 나면 잠시 기다렸다 다시 시도합니다.
포트는 5432(세션 모드)만 씁니다(6543 트랜잭션 모드는 이 계정에서 접속되지 않음).

**접속 허용 IP**: Supabase 풀러에 허용 IP 목록이 걸려 있어, 목록에 없는 곳에서 접속하면
`(EADDRNOTALLOWED) address not in tenant allow_list` 로 거부됩니다. 회사 IP에서는 되지만 Cloudflare Workers의
나가는 IP(고정되지 않은 Cloudflare 대역, 예: 104.28.x.x)는 막혀 있어 **운영 배포 전에 이 문제가 풀려야 합니다**.

## DB TLS (functions/lib/pgTlsSocket.js)
Supabase DB 인증서는 Supabase 자체 인증기관(Supabase Root 2021 CA)이 발급해서, 공인 인증기관만 믿는
Cloudflare Workers 내장 TLS로는 연결되지 않습니다(사용자 CA를 지정할 방법도 없음). 그래서 암호화 없는 TCP 위에서
순수 JS TLS 1.3 라이브러리 `subtls`로 직접 TLS를 맺고, 코드에 고정한 Supabase 루트 인증서로 인증서 체인·유효기간·
호스트 이름을 검증합니다(서버 인증서에 serverAuth 확장 용도 표시가 없어 그 항목만 요구하지 않음).
- 루트 인증서 만료: **2031-04-26** - 그 전에 Supabase 새 루트 인증서로 `SUPABASE_ROOT_CA`를 바꿔야 합니다.
- `subtls`는 버전을 고정(0.5.0)해 두었습니다. 올릴 때는 실제 연결로 다시 확인하세요.

## 최초 설정
```bash
npm install
npx wrangler login                 # Cloudflare 계정 로그인 (최초 1회, 대화형 필요)
# .dev.vars 에 DATABASE_URL=postgresql://... 추가
npm run db:schema                  # 전용 스키마에 테이블 생성 (이미 있으면 건너뜀)
```

## D1 → Supabase 데이터 이전
```bash
# wrangler.toml에 D1 바인딩이 없으므로, 아래 내용의 임시 설정 파일(저장소 밖)을 --config 로 준다:
#   name = "foamnote-d1-export"
#   compatibility_date = "2026-01-01"
#   [[d1_databases]]
#   binding = "DB"
#   database_name = "foamnote-db"
#   database_id = "983b6024-b11e-493a-a222-dbfd7946976b"
npx wrangler d1 export DB --remote --config <임시 설정 파일> --output=<저장소 밖 경로>/d1.sql
npm run db:import-d1 -- <저장소 밖 경로>/d1.sql --replace   # 대상 테이블을 비우고 한 트랜잭션으로 복사
```
덤프에는 실제 배합 데이터가 들어 있으므로 저장소 밖에 두고, 이전 후 지웁니다.

## 배포
```bash
npx wrangler pages secret put DATABASE_URL --project-name foamnote-app   # 최초 1회
npm run deploy
```

## 데이터 구조
recipes / materials / recipe_materials / production_records / production_variables /
quality_items / quality_results / similarity_settings

- 레시피와 실제 생산기록은 분리되어 있으며, 레시피 수정 후에도 과거 생산 당시 기록(`recipe_name_snapshot`)은 유지됩니다.
- 생산변수·품질항목은 카탈로그 테이블(`similarity_settings`, `quality_items`)에 항목을 추가하는 방식으로 확장하며, 스키마 변경 없이 설정 화면에서 추가할 수 있습니다.

## 유사조건 검색
AI/ML을 사용하지 않습니다. 입력값이 있는 변수만 비교하여
`similarity_i = 1 - |차이| / 기준값`, `score = Σ(weight_i × similarity_i) / Σ(weight_i)` 로 점수를 계산해 내림차순 정렬합니다.
가중치는 설정 화면에서 조정할 수 있습니다.
