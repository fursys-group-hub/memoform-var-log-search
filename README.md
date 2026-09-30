# FoamNote

메모리폼 배합·생산변수·품질검사 기록/검색 웹앱 (Cloudflare Pages + Functions + D1)

## 보안 원칙 (필독)
배합 레시피와 액비는 대외비입니다.
- 실제 배합량/액비 값을 소스코드, 시드 데이터, 주석, 커밋 메시지, 로그에 절대 남기지 않습니다.
- 원료명/배합량은 배포된 앱에서 사용자가 직접 입력해 D1에만 저장합니다.
- 테스트 시에도 실제 배합값과 무관한 임의 데이터를 사용합니다.

## 구조
- `functions/` — Cloudflare Pages Functions (Hono), `/api/*`
- `client/` — React + Vite 프론트엔드
- `schema.sql` — D1 스키마 (실제 배합값 없음, 카탈로그성 이름만 시드)

## 최초 설정
```bash
npm install
npx wrangler login                 # Cloudflare 계정 로그인 (최초 1회, 대화형 필요)
npx wrangler d1 create foamnote-db # 출력된 database_id를 wrangler.toml에 반영
npm run db:local                   # 로컬 D1에 스키마 적용
npm run dev                        # http://localhost:8788
```

## 배포
```bash
npm run db:remote                  # 원격 D1에 스키마 적용 (최초 1회)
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
