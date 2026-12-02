# FoamNote

메모리폼 배합·생산변수·품질검사 기록/검색 웹앱 (Node + Hono + Supabase PostgreSQL, 사내 AI Hub 서버에 배포)

## 보안 원칙 (필독)
배합 레시피와 액비는 대외비입니다.
- 실제 배합량/액비 값을 소스코드, 시드 데이터, 주석, 커밋 메시지, 로그에 절대 남기지 않습니다.
- 원료명/배합량은 배포된 앱에서 사용자가 직접 입력해 DB(Supabase의 FoamNote 전용 스키마)에만 저장합니다.
- DB 접속 문자열(`DATABASE_URL`)은 `.dev.vars`(git 제외)와 배포 서버 환경변수(비밀값)에만 둡니다.
- 테스트 시에도 실제 배합값과 무관한 임의 데이터를 사용합니다.

## 구조
- `server/index.mjs` — Node 서버 진입점. `/api/*` 는 API, 나머지는 `client/dist` 정적 파일(없는 경로는 index.html)
- `functions/api/app.js` — API 라우트(Hono) 묶음 + 요청마다 `env.DB` 를 붙여 실행하는 `handleApi`
- `functions/lib/pgdb.js` — Postgres 연결. 라우트는 D1과 같은 `prepare/bind/first/all/run/batch` 형태로 쓰고,
  여기서 `?` → `$n`, `LIKE` → `ILIKE` 로 바꿔 보낸다. `batch`는 트랜잭션.
- `client/` — React + Vite 프론트엔드
- `schema.pg.sql` — Postgres 스키마 (운영 D1 구조를 옮긴 것, 문자열은 `COLLATE "C"`)
- `Dockerfile` — 사내 AI Hub(Coolify) 배포용 (포트 3000, 상태 점검 `/api/health`)
- `functions/api/[[path]].js`, `functions/lib/pgTlsSocket.js`, `wrangler.toml` — 예전 Cloudflare Pages 방식(아래 참고)
- `schema.sql`, `migrations/` — 예전 D1용 (참고용으로만 남김)

## DB 연결
- Supabase 안내에 따라 이 DB 사용자의 연결은 앱·DB Studio 등을 합쳐 **최대 5개**입니다.
  Node 서버는 컨테이너당 연결 풀 최대 **2개**를 함께 씁니다(재배포 중 옛·새 컨테이너가 겹쳐도 합계 4개).
  연결 수 초과 오류가 나면 잠시 기다렸다 다시 시도합니다.
- 포트는 5432(세션 모드)만 씁니다(6543 트랜잭션 모드는 이 계정에서 접속되지 않음).
- TLS: Supabase DB 인증서는 Supabase 자체 인증기관(Supabase Root 2021 CA) 발급이라, 코드에 고정한
  루트 인증서(`SUPABASE_ROOT_CA`, pgTlsSocket.js)로 검증합니다. **루트 인증서 만료 2031-04-26** - 그 전에 교체해야 합니다.
- **접속 허용 IP**: Supabase 풀러에 허용 IP 목록이 있어 회사 네트워크·사내 서버에서만 접속됩니다.
  그래서 Cloudflare Pages(나가는 IP가 고정되지 않은 Cloudflare 대역)에서는 `EADDRNOTALLOWED` 로 거부되어 쓸 수 없습니다.

## 로컬 실행
```bash
npm install
# .dev.vars 에 DATABASE_URL=postgresql://... (그 외 INITIAL_ADMIN_PASSWORD 등)
npm run db:schema                  # 전용 스키마에 테이블 생성 (이미 있으면 건너뜀)
npm run dev                        # 화면 빌드 후 http://localhost:3000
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

## 배포 (사내 AI Hub)
- 사내 배포 도구 `fursys-deploy-hub` 플러그인(`/deploy-check` → `/deploy`)으로 처음 한 번 올리고,
  이후에는 `master` 에 push 하면 자동으로 다시 배포됩니다. 진행 상황은 AI Playground > 내가 만든 앱에서 봅니다.
- 배포 서버 환경변수: `DATABASE_URL`(필수), `INITIAL_ADMIN_PASSWORD`, `RESEND_API_KEY`(선택)
- 접속은 AI Playground 를 거쳐야 열립니다(회사 계정 로그인 보호).

## 데이터 구조
recipes / materials / recipe_materials / production_records / production_variables /
quality_items / quality_results / similarity_settings

- 레시피와 실제 생산기록은 분리되어 있으며, 레시피 수정 후에도 과거 생산 당시 기록(`recipe_name_snapshot`)은 유지됩니다.
- 생산변수·품질항목은 카탈로그 테이블(`similarity_settings`, `quality_items`)에 항목을 추가하는 방식으로 확장하며, 스키마 변경 없이 설정 화면에서 추가할 수 있습니다.

## 유사조건 검색
AI/ML을 사용하지 않습니다. 입력값이 있는 변수만 비교하여
`similarity_i = 1 - |차이| / 기준값`, `score = Σ(weight_i × similarity_i) / Σ(weight_i)` 로 점수를 계산해 내림차순 정렬합니다.
가중치는 설정 화면에서 조정할 수 있습니다.
