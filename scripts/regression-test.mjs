// FoamNote 회귀검사 - 실제 배합값을 쓰지 않는 임의 테스트 데이터만 사용한다.
// 실행: node scripts/regression-test.mjs [baseUrl]  (기본 http://127.0.0.1:8788)
// 서버측(검증/필터/검색) 동작을 curl 대신 fetch로 직접 검사하고,
// 클라이언트 전용 순수함수(단위 합산)는 모듈을 그대로 import해 함께 검증한다.

import { sumByUnit, validateAmount, formatKg, fixedWeightUnit, isNonMassUnit } from '../client/src/lib/units.js';
import { validateNumber, validateWeightAmount } from '../shared/validation.js';
import { deriveFromMaterials, recalcFromTotalRatio, extractRatioCandidate, referenceTotals, scaleReference } from '../client/src/lib/blend.js';
import { computeHeightCorrection } from '../client/src/lib/heightCorrection.js';
import { formatKstDisplay } from '../client/src/lib/kstDate.js';
import { diffMaterials, diffVariables, subComponentsChanged, changedComponentKeys, amountChanged, hasBaseline } from '../client/src/lib/baselineDiff.js';
import { computeLiquidRatioDisplay, computeLiquidRatioValue } from '../client/src/lib/foam.js';
import {
  compareAmount, compareNumber, compareText, compareValue, unionByKey, formatDiff, totalMassKg, materialKey, componentKey, pairMaterialsByRole,
} from '../client/src/lib/recordCompare.js';
import { POLYOL_ROLES, MDI_ROLES } from '../client/src/lib/foam.js';
import { effectiveSubComponents } from '../client/src/lib/loadFullRecord.js';
import { computeProposedVerdict, splitIssueValue, joinIssueValue, isLegacyIssueText } from '../client/src/lib/qualityVerdict.js';
import { computeRawTotalsDetailed } from '../client/src/lib/bom.js';
import { decodePlusCode } from '../functions/lib/plusCode.js';

const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const results = [];

function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
}

// 설정(비밀번호 보호) 변경 요청에 쓸 토큰 - main() 시작 시 로그인해서 채운다. 토큰이 없어도 조회(GET)는
// 그대로 동작하고, 설정 변경(쓰기)만 인증이 필요하다.
let settingsToken = null;

async function api(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (settingsToken) headers['X-Settings-Token'] = settingsToken;
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

// 재실행 가능하도록: 이전 실행이 정리에 실패해 비활성 상태로 남아있으면 재사용/재활성화한다.
async function findOrCreateMaterial(name) {
  const list = (await api('GET', '/materials?include_inactive=1')).json || [];
  const existing = list.find((m) => m.name === name);
  if (existing) {
    if (!existing.is_active) await api('PUT', `/materials/${existing.id}`, { name, unit: 'kg', is_active: 1 });
    return existing.id;
  }
  return (await api('POST', '/materials', { name, unit: 'kg' })).json?.id;
}

async function findOrCreateDefectType(label) {
  const list = (await api('GET', '/defects/types')).json || [];
  const existing = list.find((t) => t.label === label);
  if (existing) return existing.id;
  const key = label.trim().toLowerCase().replace(/\s+/g, '_');
  return (await api('POST', '/settings/defect-types', { key, label })).json?.id;
}

// 레시피명은 제품구분_구분_버전으로 자동 생성되므로, 여기서는 제품구분 TEST_QA + 버전 name 으로 만든다.
async function findOrCreateRecipe(name, body) {
  const fullName = `TEST_QA_${name}`;
  const list = (await api('GET', `/recipes?include_inactive=1&q=${encodeURIComponent(name)}`)).json || [];
  const existing = list.find((r) => r.name === fullName);
  const payload = { ...body, product_type: 'TEST_QA', category: '', version_label: name };
  if (existing) {
    await api('PUT', `/recipes/${existing.id}`, payload);
    return existing.id;
  }
  return (await api('POST', '/recipes', payload)).json?.id;
}

async function main() {
  // ---------- -1. 설정 비밀번호 로그인(설정 변경 테스트에 필요) ----------
  // 격리된 테스트 서버의 SETTINGS_PASSWORD 환경변수를 그대로 써서 로그인한다 - 비밀번호를 코드에 넣지 않는다.
  const loginRes = await api('POST', '/auth/login', { password: process.env.SETTINGS_PASSWORD || '' });
  check('설정 로그인: SETTINGS_PASSWORD 환경변수로 토큰 발급', loginRes.status === 200 && !!loginRes.json?.token, JSON.stringify(loginRes.status));
  if (loginRes.status === 200) settingsToken = loginRes.json.token;
  const badLogin = await api('POST', '/auth/login', { password: 'TEST_QA_잘못된비밀번호' });
  check('설정 로그인: 잘못된 비밀번호 거부(401)', badLogin.status === 401, JSON.stringify(badLogin.json));
  const noToken = await fetch(`${BASE}/api/settings/similarity`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ variable_key: 'test_qa_noauth', label: 'x', weight: 1 }) });
  check('설정 변경: 토큰 없이 쓰기 요청 거부(401)', noToken.status === 401);

  // ---------- 0. 순수함수 단위 테스트 ----------
  check('10g + 1kg = 1.01 kg', sumByUnit([{ amount: 10, unit: 'g' }, { amount: 1, unit: 'kg' }]).join(',') === '1.01 kg');
  check('질량/부피/개수는 별도 합계(3그룹)', (() => {
    const r = sumByUnit([{ amount: 1, unit: 'kg' }, { amount: 500, unit: 'ml' }, { amount: 3, unit: '개' }]);
    return r.length === 3 && r.includes('1 kg') && r.includes('0.5 L') && r.includes('3 개');
  })(), sumByUnit([{ amount: 1, unit: 'kg' }, { amount: 500, unit: 'ml' }, { amount: 3, unit: '개' }]).join(' | '));
  check('validateAmount: 음수 거부', !!validateAmount(-1));
  check('validateAmount: 0은 허용(빈값 아님)', validateAmount(0) === null);
  check('validateAmount: 빈값은 허용(필수 아님)', validateAmount('') === null);
  check('validateNumber: 비유한값(Infinity) 거부', !!validateNumber(Infinity, { min: 0, label: 'x' }));
  check('validateNumber: 유효 지수표기 허용(범위 내)', validateNumber('1.5e1', { min: 0, max: 20, label: 'x' }) === null);
  check('validateNumber: 지수표기라도 범위초과면 거부', !!validateNumber('1e100', { min: 0, max: 20, label: 'x' }));

  // ---------- 1. 서버 숫자 검증 ----------
  let r = await api('POST', '/recipes', { name: 'TEST_QA_0930_근사레시피', target_density: -55 });
  check('레시피 목표밀도 음수 서버 거부(400)', r.status === 400, JSON.stringify(r.json));

  const polId = await findOrCreateMaterial('TEST_QA_POL');
  const mdiId = await findOrCreateMaterial('TEST_QA_MDI');
  check('테스트 원료 준비(신규 생성 또는 기존 재사용)', !!polId && !!mdiId);

  const recipeId = await findOrCreateRecipe('TEST_QA_0930_근사레시피', {
    target_density: 55, target_hardness: 8,
    materials: [{ material_id: polId, amount: 100, role: 'Polyol' }, { material_id: mdiId, amount: 38, role: 'MDI' }],
  });
  check('레시피 준비(양수 밀도/경도, 신규 생성 또는 기존 재사용)', !!recipeId, String(recipeId));

  const defectTypeId = await findOrCreateDefectType('TEST_QA_불량유형');
  check('불량유형 준비(신규 생성 또는 기존 재사용)', !!defectTypeId, String(defectTypeId));

  const TEST_QA_MATERIALS = [{ material_name: 'TEST_QA_원료', amount: 1, unit: 'kg' }];
  const TEST_QA_WORKER = 'TEST_QA_작업자';

  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: recipeId, lot: 'TEST_QA_TMP', variables: { polyol_kg: -1 } });
  check('생산 Polyol 음수 서버 거부(400)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: recipeId, lot: 'TEST_QA_TMP', variables: { humidity_pct: 101 } });
  check('생산 습도 101 서버 거부(400, 0~100 범위)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: recipeId, lot: 'TEST_QA_TMP', variables: { material_temp_c: -15 } });
  check('생산 원료온도 음수 허용(온도는 음수 가능)', r.status === 201, JSON.stringify(r.json));
  if (r.status === 201) await api('DELETE', `/production/${r.json.id}`);

  const winterVars = { material_temp_c: 10, room_temp_c: 10, humidity_pct: 30 };
  const summerVars = { material_temp_c: 32, room_temp_c: 32, humidity_pct: 80 };
  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: recipeId, lot: 'TEST_QA_WINTER', variables: winterVars });
  const winterId = r.json?.id;
  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: recipeId, lot: 'TEST_QA_SUMMER', variables: summerVars });
  const summerId = r.json?.id;
  check('겨울/여름 테스트 생산기록 생성', !!winterId && !!summerId);

  r = await api('PUT', `/quality/${winterId}`, { inspected_at: '2026-09-01', results: { density: -1 } });
  check('품질 밀도 음수 서버 거부(400)', r.status === 400, JSON.stringify(r.json));
  r = await api('PUT', `/quality/${winterId}`, { inspected_at: '2026-09-01', results: { hardness: -2 } });
  check('품질 경도 음수 서버 거부(400)', r.status === 400, JSON.stringify(r.json));
  r = await api('PUT', `/quality/${winterId}`, { inspected_at: '2026-09-01', results: { sag_factor: 1e100 } });
  check('품질 Sag Factor 1e100 서버 거부(400, 항목별 상한)', r.status === 400, JSON.stringify(r.json));
  r = await api('PUT', `/quality/${winterId}`, { inspected_at: '2026-09-01', results: { sag_factor: 5.5e0 } });
  check('품질 Sag Factor 유효 지수표기(정상 범위) 허용', r.status === 200, JSON.stringify(r.json));

  r = await api('POST', '/settings/similarity', { variable_key: 'test_qa_dummy', label: 'TEST_QA_더미', weight: -1 });
  check('검색 가중치 음수 서버 거부(400)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/search/similarity', { conditions: { humidity_pct: 101 } });
  check('검색 습도 101 서버 거부(400, 계산 안 함)', r.status === 400, JSON.stringify(r.json));

  // ---------- 2. 불량 대응 변수값 필터 ----------
  r = await api('POST', '/defects', {
    occurred_at: '2026-09-01', product_type: 'TEST_QA', production_id: winterId, defect_type_id: defectTypeId,
    description: 'TEST_QA_0930 불량 필터 검증',
    variable_changes: [{ variable_key: 'test_qa_custom_flag', before_value: '0', after_value: '1' }],
  });
  const defectId = r.json?.id;
  check('테스트 불량기록 생성(변경 변수 0->1)', r.status === 201 && !!defectId, JSON.stringify(r.json));

  // 상세 기록 화면이 연결된 불량 대응을 찾을 때 쓰는 필터(production_id)
  r = await api('GET', `/defects?production_id=${winterId}`);
  check('불량대응 production_id 필터로 연결 기록 검출(상세화면용)', Array.isArray(r.json) && r.json.some((d) => d.id === defectId), JSON.stringify(r.json));

  // 품질검사 화면에서 [불량 대응 기록 작성]을 다시 누르면(이미 기록이 있으면) 새로 만들지 않고 가장
  // 최근 기록의 수정화면을 열어야 한다 - production_id로 조회했을 때 가장 최근 것이 맨 앞에 와야 한다.
  r = await api('POST', '/defects', { occurred_at: '2026-09-02', product_type: 'TEST_QA', production_id: winterId, defect_type_id: defectTypeId, description: 'TEST_QA_0930_두번째' });
  const defectId2 = r.json?.id;
  check('불량대응: 같은 생산기록에 두번째 기록 생성 성공', r.status === 201 && !!defectId2, JSON.stringify(r.json));
  r = await api('GET', `/defects?production_id=${winterId}`);
  check(
    '불량대응: production_id로 조회 시 가장 최근(두번째) 기록이 맨 앞 - 다시 누르면 이 기록의 수정화면이 열려야 함',
    r.json?.[0]?.id === defectId2,
    JSON.stringify(r.json?.map((d) => d.id))
  );
  await api('DELETE', `/defects/${defectId2}`);

  r = await api('GET', `/defects?variable_key=test_qa_custom_flag&value_scope=change_after&variable_value=999`);
  check('변경후값 999로 검색 시 0건(값 불일치)', Array.isArray(r.json) && r.json.length === 0, JSON.stringify(r.json));

  r = await api('GET', `/defects?variable_key=test_qa_custom_flag&value_scope=change_after&variable_value=1`);
  check('변경후값 1로 검색 시 검출', Array.isArray(r.json) && r.json.some((d) => d.id === defectId), JSON.stringify(r.json));

  r = await api('GET', `/defects?variable_key=test_qa_custom_flag&value_scope=change_before&variable_value=1`);
  check('변경전값 1로 검색 시 0건(전값은 0이었음)', Array.isArray(r.json) && r.json.length === 0, JSON.stringify(r.json));

  r = await api('GET', `/defects?variable_key=test_qa_custom_flag&value_scope=change_before&variable_value=0`);
  check('변경전값 0으로 검색 시 검출(0과 빈값 구분)', Array.isArray(r.json) && r.json.some((d) => d.id === defectId), JSON.stringify(r.json));

  // scope 지정 없이 변수명만 주면 기본 scope는 'production'이다(생산조건과 변경값을 명확히 구분하기 위해
  // 모호하게 두 곳을 다 뒤지지 않는다) - 그래서 이 키는 검출되지 않는 것이 맞다.
  r = await api('GET', `/defects?variable_key=test_qa_custom_flag`);
  check('scope 미지정 시 기본은 생산조건 검색(변경변수 전용 키는 0건)', Array.isArray(r.json) && r.json.length === 0, JSON.stringify(r.json));

  r = await api('GET', `/defects?variable_key=test_qa_custom_flag&value_scope=change_after`);
  check('scope=change_after + 값 없이 변수명만으로 검색 시 검출(존재 여부만)', Array.isArray(r.json) && r.json.some((d) => d.id === defectId), JSON.stringify(r.json));

  r = await api('GET', `/defects?variable_key=material_temp_c&value_scope=production&variable_value=10`);
  check('생산조건 값(원료온도 10) 검색은 겨울 기록만 매치', Array.isArray(r.json) && r.json.some((d) => d.production_id === winterId) && !r.json.some((d) => d.production_id === summerId), JSON.stringify(r.json));

  // ---------- 3. MDI/POL 온도 + 원료온도 보존 ----------
  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, lot: 'TEST_QA_TEMP', variables: { material_temp_c: 21, mdi_temp_c: 24, pol_temp_c: 22 } });
  const tempProdId = r.json?.id;
  check('MDI온도/POL온도 별도 기록 가능', r.status === 201, JSON.stringify(r.json));
  if (tempProdId) {
    r = await api('GET', `/production/${tempProdId}`);
    const vars = Object.fromEntries((r.json.variables || []).map((v) => [v.variable_key, v.value_number]));
    check('기존 원료온도(material_temp_c)는 그대로 보존', vars.material_temp_c === 21);
    check('MDI온도 별도 저장', vars.mdi_temp_c === 24);
    check('POL온도 별도 저장', vars.pol_temp_c === 22);
    await api('DELETE', `/production/${tempProdId}`);
  }

  // ---------- 5. 유사검색 가중치/커버리지 회귀 ----------
  r = await api('POST', '/search/similarity', { conditions: { material_temp_c: 10, humidity_pct: 30 }, filters: { product_type: 'TEST_QA' } });
  const top1 = r.json?.results?.[0];
  check('겨울 조건 검색 시 겨울 기록이 1위', top1?.id === winterId, JSON.stringify(top1));

  r = await api('POST', '/search/similarity', { conditions: { material_temp_c: 32, humidity_pct: 80 }, filters: { product_type: 'TEST_QA' } });
  const top1s = r.json?.results?.[0];
  check('여름 조건 검색 시 여름 기록이 1위', top1s?.id === summerId, JSON.stringify(top1s));

  const settingsList = (await api('GET', '/settings/similarity')).json;
  const tempSetting = settingsList.find((s) => s.variable_key === 'material_temp_c');
  const humiditySetting = settingsList.find((s) => s.variable_key === 'humidity_pct');
  // 원료온도는 기본이 사용 안 함(비활성)이다 - 이 블록은 가중치/커버리지 계산만 검증하는 용도로 잠시
  // 켜두고, 끝에서 반드시 테스트 시작 시점의 사용 여부로 되돌린다(임의로 켜진 채 남기지 않음).
  const tempOriginalEnabled = tempSetting.is_enabled;
  const humidityOriginalEnabled = humiditySetting.is_enabled;

  async function setWeights(tempW, humW) {
    await api('PUT', `/settings/similarity/${tempSetting.id}`, { label: tempSetting.label, unit: tempSetting.unit, weight: tempW, is_enabled: 1, min_value: tempSetting.min_value, max_value: tempSetting.max_value });
    await api('PUT', `/settings/similarity/${humiditySetting.id}`, { label: humiditySetting.label, unit: humiditySetting.unit, weight: humW, is_enabled: 1, min_value: humiditySetting.min_value, max_value: humiditySetting.max_value });
  }

  await setWeights(10, 1);
  r = await api('POST', '/search/similarity', { conditions: { material_temp_c: 10, humidity_pct: 80 }, filters: { product_type: 'TEST_QA' } });
  const crossA = r.json?.results?.[0];
  check('교차조건(10C/80%) 온도가중치 10:1 -> 겨울(온도일치) 1위', crossA?.id === winterId, JSON.stringify(crossA));

  await setWeights(1, 10);
  r = await api('POST', '/search/similarity', { conditions: { material_temp_c: 10, humidity_pct: 80 }, filters: { product_type: 'TEST_QA' } });
  const crossB = r.json?.results?.[0];
  check('교차조건(10C/80%) 습도가중치 1:10 -> 여름(습도일치) 1위(순위 반전)', crossB?.id === summerId, JSON.stringify(crossB));

  await setWeights(0, 0);
  r = await api('POST', '/search/similarity', { conditions: { material_temp_c: 10, humidity_pct: 80 }, filters: { product_type: 'TEST_QA' } });
  check('가중치 모두 0이면 zero_weight 플래그와 함께 점수 없이 목록만 반환', r.json?.zero_weight === true && r.json.results.every((x) => x.score === null), JSON.stringify(r.json));

  await setWeights(1, 1); // 원상 복구

  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, lot: 'TEST_QA_PARTIAL', variables: { material_temp_c: 10 } });
  const partialId = r.json?.id;
  r = await api('POST', '/search/similarity', { conditions: { material_temp_c: 10, humidity_pct: 30 }, filters: { product_type: 'TEST_QA' } });
  const list = r.json?.results || [];
  const partial = list.find((x) => x.id === partialId);
  const winter = list.find((x) => x.id === winterId);
  check(
    '누락값(1개 변수만 보유) 기록이 완전 일치(2개 보유) 기록보다 부당하게 앞서지 않음',
    !!winter && !!partial && (winter.score ?? -1) >= (partial.score ?? -1),
    `winter=${winter?.score} partial=${partial?.score}`
  );
  if (partialId) await api('DELETE', `/production/${partialId}`);
  // is_enabled를 테스트 시작 시점 값으로 정확히 복원한다(원료온도 기본값=사용 안 함을 임의로 바꾸지 않음).
  await api('PUT', `/settings/similarity/${tempSetting.id}`, { label: tempSetting.label, unit: tempSetting.unit, weight: tempSetting.weight, is_enabled: tempOriginalEnabled, min_value: tempSetting.min_value, max_value: tempSetting.max_value });
  await api('PUT', `/settings/similarity/${humiditySetting.id}`, { label: humiditySetting.label, unit: humiditySetting.unit, weight: humiditySetting.weight, is_enabled: humidityOriginalEnabled, min_value: humiditySetting.min_value, max_value: humiditySetting.max_value });

  // ---------- 4. 저장 안정성(서버 레벨: 동시 업데이트가 검증을 우회하지 않는지) ----------
  r = await api('PUT', `/production/${winterId}`, { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: recipeId, lot: 'TEST_QA_WINTER', variables: { ...winterVars, humidity_pct: 200 } });
  check('생산 수정 시에도 서버 검증 적용(습도 200 거부)', r.status === 400, JSON.stringify(r.json));
  r = await api('GET', `/production/${winterId}/revisions`);
  check('생산 수정 이력 조회 가능', Array.isArray(r.json));

  r = await api('DELETE', `/production/${winterId}`);
  check('품질/불량 연결된 생산기록 삭제 차단(409)', r.status === 409, JSON.stringify(r.json));

  // ---------- 빠른 시편 기록: 시편번호(서버 자동발급 YYMMDD_순번)/기준확정 ----------
  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, recipe_id: recipeId,
    baseline_confirmed: true,
    materials: [{ material_id: polId, amount: 100, role: 'Polyol' }, { material_id: mdiId, amount: 38, role: 'MDI' }],
  });
  const specimenId = r.json?.id;
  const specimenNo = r.json?.specimen_no;
  check('시편 등록(기준대로 발포, baseline_confirmed=true, 시편번호 자동발급)', r.status === 201 && !!specimenId && /^\d{6}_\d+$/.test(specimenNo || ''), JSON.stringify(r.json));

  r = await api('GET', `/production/${specimenId}`);
  check('시편 조회 시 specimen_no/baseline_confirmed 저장 확인', r.json?.specimen_no === specimenNo && r.json?.baseline_confirmed === 1, JSON.stringify(r.json));

  r = await api('GET', `/production?specimen_no=${encodeURIComponent(specimenNo)}`);
  check('시편번호 정확일치 검색(중복 확인용)으로 검출', Array.isArray(r.json) && r.json.some((p) => p.id === specimenId), JSON.stringify(r.json));

  r = await api('GET', `/production?specimen_no=${encodeURIComponent('TEST_QA_SPEC_NOPE')}`);
  check('존재하지 않는 시편번호는 0건(중복 아님)', Array.isArray(r.json) && r.json.length === 0, JSON.stringify(r.json));

  r = await api('GET', `/production?q=${encodeURIComponent(specimenNo)}`);
  check('시편번호 부분검색(q) 동작', Array.isArray(r.json) && r.json.some((p) => p.id === specimenId), JSON.stringify(r.json));

  r = await api('POST', '/search/similarity', { conditions: {}, filters: { q: specimenNo } });
  check('유사검색 필터에서도 시편번호(q) 검색 동작', Array.isArray(r.json?.results) && r.json.results.some((p) => p.id === specimenId), JSON.stringify(r.json));

  await api('DELETE', `/production/${specimenId}`);

  // ---------- 설정 검증/자동저장 안정화 ----------
  // 실제로 행이 생성되면 삭제 API가 없으므로, 여기서는 "거부되어 아무 것도 만들어지지 않는" 경로만 검증한다.
  r = await api('POST', '/settings/similarity', { variable_key: 'polyol_kg', label: '중복테스트', weight: 1 });
  check('검색 중요도: 이미 쓰는 키로 등록 시 거부(중복 방지)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/settings/similarity', { variable_key: 'test_qa_should_not_be_created', label: '테스트', weight: 1, min_value: 100, max_value: 0 });
  check('검색 중요도: 최소>최대 값으로 등록 시 거부(재현된 버그 수정 확인)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/settings/similarity', { variable_key: 'test_qa_should_not_be_created2', label: '   ', weight: 1 });
  check('검색 중요도: 공백만 있는 이름은 거부', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/settings/quality-items', { key: 'density', label: '중복테스트', data_type: 'number' });
  check('품질항목: 이미 쓰는 키로 등록 시 거부(중복 방지)', r.status === 400, JSON.stringify(r.json));

  // 최소/최대를 한 번의 요청으로 같이 보냈을 때 둘 다 정확히 반영되는지(연속 편집 경쟁 수정의 핵심 경로)
  const settingsBefore = (await api('GET', '/settings/similarity')).json;
  const humiditySetting2 = settingsBefore.find((s) => s.variable_key === 'humidity_pct');
  r = await api('PUT', `/settings/similarity/${humiditySetting2.id}`, { label: humiditySetting2.label, unit: humiditySetting2.unit, weight: humiditySetting2.weight, is_enabled: 1, min_value: 3, max_value: 97 });
  check('검색 중요도: 최소/최대 동시 적용 성공', r.status === 200, JSON.stringify(r.json));
  r = await api('GET', '/settings/similarity');
  const humidityAfter = r.json.find((s) => s.variable_key === 'humidity_pct');
  check('검색 중요도: 재조회 시 최소/최대 값이 모두 유지됨', humidityAfter.min_value === 3 && humidityAfter.max_value === 97, JSON.stringify(humidityAfter));
  // 원상 복구
  await api('PUT', `/settings/similarity/${humiditySetting2.id}`, { label: humiditySetting2.label, unit: humiditySetting2.unit, weight: humiditySetting2.weight, is_enabled: 1, min_value: 0, max_value: 100 });

  // 사용 중지해도 과거 기록/검색 연결은 보존되는지
  const disableCheckProd = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, lot: 'TEST_QA_DISABLE_CHECK' });
  const disableCheckProdId = disableCheckProd.json.id;
  await api('PUT', `/quality/${disableCheckProdId}`, { inspected_at: '2026-09-01', results: { density: 55 } });
  const qualityItems = (await api('GET', '/settings/quality-items')).json;
  const densityItem = qualityItems.find((i) => i.key === 'density');
  await api('PUT', `/settings/quality-items/${densityItem.id}`, { label: densityItem.label, unit: densityItem.unit, data_type: densityItem.data_type, is_active: 0, min_value: densityItem.min_value, max_value: densityItem.max_value });
  r = await api('GET', `/quality/${disableCheckProdId}`);
  check('품질항목 사용중지 후에도 과거 검사값은 그대로 조회됨', Array.isArray(r.json) && r.json.some((x) => x.item_key === 'density' && x.value_number === 55), JSON.stringify(r.json));
  // 원상 복구
  await api('PUT', `/settings/quality-items/${densityItem.id}`, { label: densityItem.label, unit: densityItem.unit, data_type: densityItem.data_type, is_active: 1, min_value: densityItem.min_value, max_value: densityItem.max_value });
  await api('PUT', `/quality/${disableCheckProdId}`, { results: {} });
  await api('DELETE', `/production/${disableCheckProdId}`);

  // 빈 문자열 FK(recipe_id/production_id/defect_type_id)가 500을 유발하지 않는지 확인
  // (신규 제품처럼 레시피를 선택하지 않은 채 저장하면 폼이 ''를 보내는데, 과거에는 이 값이
  //  그대로 FK 컬럼에 바인딩되어 FOREIGN KEY constraint 위반으로 500이 발생했다.)
  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, recipe_id: '', size: '', lot: 'TEST_QA_EMPTY_FK', note: '',
  });
  check('생산기록: recipe_id가 빈 문자열이어도 500 없이 저장됨', r.status === 201, JSON.stringify(r.json));
  const emptyFkProdId = r.json?.id;
  r = await api('GET', `/production/${emptyFkProdId}`);
  check('생산기록: 빈 문자열 recipe_id는 null로 저장/조회됨', r.json?.recipe_id === null, JSON.stringify(r.json));

  // 불량유형(defect_type_id) 미선택은 거부된다(필수화) - 다른 FK(production_id/after_production_id)는
  // 빈 문자열이어도 500 없이 null로 저장되는지를 유효한 불량유형과 함께 확인한다.
  r = await api('POST', '/defects', {
    occurred_at: '2026-09-01', product_type: 'TEST_QA', defect_type_id: '',
    description: 'TEST_QA_EMPTY_FK_NO_TYPE',
  });
  check('불량대응: 불량유형 미선택 시 거부(400, 필수화)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/defects', {
    occurred_at: '2026-09-01', product_type: 'TEST_QA', production_id: '', defect_type_id: defectTypeId, after_production_id: '',
    description: 'TEST_QA_EMPTY_FK', cause: '', action_taken: '', result_after: '',
  });
  check('불량대응: production_id/after_production_id가 빈 문자열이어도 500 없이 저장됨', r.status === 201, JSON.stringify(r.json));
  const emptyFkDefectId = r.json?.id;
  r = await api('GET', `/defects/${emptyFkDefectId}`);
  check(
    '불량대응: 빈 문자열 FK(production_id/after_production_id)는 null로 저장/조회됨',
    r.json?.production_id === null && r.json?.after_production_id === null,
    JSON.stringify(r.json)
  );

  // 조치 전후 비교(상세화면용): after_production_id로 실제 연결 저장되는지 확인
  r = await api('PUT', `/defects/${emptyFkDefectId}`, {
    occurred_at: '2026-09-01', product_type: 'TEST_QA', production_id: winterId, defect_type_id: defectTypeId, after_production_id: summerId,
    description: 'TEST_QA_EMPTY_FK', cause: '', action_taken: '', result_after: '',
  });
  check('불량대응 수정: after_production_id 연결 저장', r.status === 200, JSON.stringify(r.json));
  r = await api('GET', `/defects/${emptyFkDefectId}`);
  check('불량대응: after_production_id 재조회 시 유지됨', String(r.json?.after_production_id) === String(summerId), JSON.stringify(r.json));

  await api('DELETE', `/defects/${emptyFkDefectId}`);
  await api('DELETE', `/production/${emptyFkProdId}`);

  // ---------- 원료 기본 역할: 처음 저장 시 자동으로 채워지고, 이후 다른 역할로 저장해도 바뀌지 않는지 ----------
  const roleMatId = await findOrCreateMaterial('TEST_QA_ROLEMAT');
  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_ROLE_TEST1',
    materials: [{ material_id: roleMatId, amount: 1, role: 'TEST_QA_ROLE_A' }],
  });
  const roleTestProdId1 = r.json?.id;
  check('원료 역할: 역할과 함께 생산기록 저장 성공', r.status === 201 && !!roleTestProdId1, JSON.stringify(r.json));

  let matList = (await api('GET', '/materials?include_inactive=1')).json || [];
  let roleMat = matList.find((m) => m.id === roleMatId);
  check('원료 역할: 저장 시 기본 역할이 자동으로 채워짐(기록마다 재입력 불필요)', !!roleMat?.default_role, JSON.stringify(roleMat));
  const roleAfterFirstSave = roleMat?.default_role;

  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_ROLE_TEST2',
    materials: [{ material_id: roleMatId, amount: 1, role: 'TEST_QA_ROLE_B' }],
  });
  const roleTestProdId2 = r.json?.id;
  check('원료 역할: 다른 역할로 다시 저장 성공', r.status === 201 && !!roleTestProdId2, JSON.stringify(r.json));

  matList = (await api('GET', '/materials?include_inactive=1')).json || [];
  roleMat = matList.find((m) => m.id === roleMatId);
  check('원료 역할: 이미 채워진 기본값은 다른 역할로 다시 저장해도 바뀌지 않음', roleMat?.default_role === roleAfterFirstSave, JSON.stringify(roleMat));

  await api('DELETE', `/production/${roleTestProdId1}`);
  await api('DELETE', `/production/${roleTestProdId2}`);
  await api('DELETE', `/materials/${roleMatId}`);

  // ---------- 설정(관리자) 화면에서만 원료 역할을 지정/수정할 수 있는지 ----------
  r = await api('POST', '/materials', { name: 'TEST_QA_ROLEADMIN', unit: 'kg', default_role: 'Polyol' });
  const roleAdminMatId = r.json?.id;
  check('설정: 원료 등록 시 역할 지정 저장', r.status === 201 && !!roleAdminMatId, JSON.stringify(r.json));

  r = await api('GET', '/materials?include_inactive=1');
  let roleAdminMat = (r.json || []).find((m) => m.id === roleAdminMatId);
  check('설정: 등록한 원료의 역할이 그대로 조회됨', roleAdminMat?.default_role === 'Polyol', JSON.stringify(roleAdminMat));

  r = await api('PUT', `/materials/${roleAdminMatId}`, { name: 'TEST_QA_ROLEADMIN', unit: 'kg', is_active: 1, default_role: 'MDI' });
  check('설정: 원료 수정으로 역할 변경 저장', r.status === 200, JSON.stringify(r.json));
  r = await api('GET', '/materials?include_inactive=1');
  roleAdminMat = (r.json || []).find((m) => m.id === roleAdminMatId);
  check('설정: 수정한 역할이 재조회 시 반영됨', roleAdminMat?.default_role === 'MDI', JSON.stringify(roleAdminMat));

  await api('DELETE', `/materials/${roleAdminMatId}`);

  // ---------- 원료 하위 구성(BOM, 1단계): 등록/비례환산/자기참조 거부/잘못된 투입량 거부 ----------
  const bomParentId = await findOrCreateMaterial('TEST_QA_A_POL');
  const bomComp1Id = await findOrCreateMaterial('TEST_QA_1_BASE_POL');
  const bomComp2Id = await findOrCreateMaterial('TEST_QA_2_BASE_POL');
  const bomComp3Id = await findOrCreateMaterial('TEST_QA_CROSSLINKER');
  const bomComp4Id = await findOrCreateMaterial('TEST_QA_H2O');

  r = await api('PUT', `/materials/${bomParentId}/components`, {
    components: [
      { material_id: bomComp1Id, amount: 70, unit: 'g' },
      { material_id: bomComp2Id, amount: 15, unit: 'g' },
      { material_id: bomComp3Id, amount: 5, unit: 'g' },
      { material_id: bomComp4Id, amount: 10, unit: 'g' },
    ],
  });
  check('원료 하위구성: 등록 성공(A Pol = 1 Base Pol70 + 2 Base Pol15 + 가교제5 + H2O10)', r.status === 200, JSON.stringify(r.json));

  r = await api('GET', `/materials/${bomParentId}`);
  check('원료 하위구성: 조회 시 4개 구성요소 반환', Array.isArray(r.json?.components) && r.json.components.length === 4, JSON.stringify(r.json));
  const comp1Amount = r.json.components.find((x) => x.component_material_id === bomComp1Id)?.amount;
  // 중량은 kg로 고정되므로 70g로 입력해도 서버가 0.07kg로 환산해 저장한다.
  check('원료 하위구성: 구성요소별 투입량 보존(1 Base Pol=70g=0.07kg)', comp1Amount === 0.07, JSON.stringify(r.json.components));

  r = await api('PUT', `/materials/${bomParentId}/components`, { components: [{ material_id: bomParentId, amount: 1, unit: 'g' }] });
  check('원료 하위구성: 자기 자신 참조 거부(400)', r.status === 400, JSON.stringify(r.json));

  r = await api('PUT', `/materials/${bomParentId}/components`, { components: [{ material_id: bomComp1Id, amount: -5, unit: 'g' }] });
  check('원료 하위구성: 0 이하 투입량 거부(400)', r.status === 400, JSON.stringify(r.json));

  // 등록이 그대로 유지되는지(위 거부 시도들이 기존 구성을 깨지 않았는지)
  r = await api('GET', `/materials/${bomParentId}`);
  check('원료 하위구성: 잘못된 저장 시도 후에도 기존 구성 그대로 유지', r.json?.components?.length === 4, JSON.stringify(r.json));

  // 중복 하위 원료 입력: 500이 아니라 이해 가능한 400으로 거부되고 기존 구성은 보존되어야 함
  r = await api('PUT', `/materials/${bomParentId}/components`, {
    components: [{ material_id: bomComp1Id, amount: 10, unit: 'g' }, { material_id: bomComp1Id, amount: 20, unit: 'g' }],
  });
  check('원료 하위구성: 동일 하위 원료 중복 입력 시 500이 아닌 400으로 거부', r.status === 400, JSON.stringify(r.json));
  r = await api('GET', `/materials/${bomParentId}`);
  check('원료 하위구성: 중복 입력 거부 후에도 기존 구성 그대로 유지', r.json?.components?.length === 4, JSON.stringify(r.json));

  // 간접 순환 차단: A(bomParentId)->B(bomComp1Id)로 이미 구성된 상태에서, B->A로 저장하면
  // A->B->A 순환이 되므로 거부되어야 한다.
  r = await api('PUT', `/materials/${bomComp1Id}/components`, { components: [{ material_id: bomParentId, amount: 1, unit: 'g' }] });
  check('원료 하위구성: 간접 순환(A->B->A) 저장 거부(400)', r.status === 400, JSON.stringify(r.json));
  r = await api('GET', `/materials/${bomComp1Id}`);
  check('원료 하위구성: 순환 거부 후 B의 기존 구성(없음) 그대로 유지', (r.json?.components?.length || 0) === 0, JSON.stringify(r.json));

  // 3단계 간접 순환(A->B->C->A, 서로 직접 연결되지 않은 새 원료들로): cyc1->cyc2->cyc3 체인을 만든 뒤
  // cyc3가 cyc1을 하위 항목으로 가지려 하면(cyc1이 cyc2를 거쳐 cyc3로 되돌아오므로) 거부되어야 한다.
  const cyc1 = await findOrCreateMaterial('TEST_QA_CYC1');
  const cyc2 = await findOrCreateMaterial('TEST_QA_CYC2');
  const cyc3 = await findOrCreateMaterial('TEST_QA_CYC3');
  await api('PUT', `/materials/${cyc1}/components`, { components: [{ material_id: cyc2, amount: 1, unit: 'g' }] });
  await api('PUT', `/materials/${cyc2}/components`, { components: [{ material_id: cyc3, amount: 1, unit: 'g' }] });
  r = await api('PUT', `/materials/${cyc3}/components`, { components: [{ material_id: cyc1, amount: 1, unit: 'g' }] });
  check('원료 하위구성: 간접 순환(A->B->C->A, 3단계) 저장 거부(400)', r.status === 400, JSON.stringify(r.json));
  r = await api('GET', `/materials/${cyc3}`);
  check('원료 하위구성: 3단계 순환 거부 후 C의 기존 구성(없음) 그대로 유지', (r.json?.components?.length || 0) === 0, JSON.stringify(r.json));

  await api('PUT', `/materials/${cyc1}/components`, { components: [] });
  await api('PUT', `/materials/${cyc2}/components`, { components: [] });
  await api('DELETE', `/materials/${cyc1}`);
  await api('DELETE', `/materials/${cyc2}`);
  await api('DELETE', `/materials/${cyc3}`);

  await api('PUT', `/materials/${bomComp1Id}/components`, { components: [] });
  await api('DELETE', `/materials/${bomParentId}`);
  await api('DELETE', `/materials/${bomComp1Id}`);
  await api('DELETE', `/materials/${bomComp2Id}`);
  await api('DELETE', `/materials/${bomComp3Id}`);
  await api('DELETE', `/materials/${bomComp4Id}`);

  // ---------- 원료 완전삭제: 레시피 삭제(소프트 삭제)로 더 이상 활성 참조가 없으면 완전삭제 가능해야 함 ----------
  // 레시피는 재활성화 API가 없어(삭제=비활성화, 영구) findOrCreateRecipe로 재사용하면 이전 실행에서
  // 이미 비활성화된 레시피를 다시 집어 '활성 상태' 전제가 깨진다 - 매번 새로 만든다.
  const delTestMatId = await findOrCreateMaterial('TEST_QA_DELCHECK_MAT');
  const delTestRecipeId = (await api('POST', '/recipes', {
    product_type: 'TEST_QA', category: 'DELCHECK', version_label: `${Date.now()}`,
    materials: [{ material_id: delTestMatId, amount: 10 }],
  })).json?.id;

  r = await api('DELETE', `/materials/${delTestMatId}`);
  check('원료 삭제: 활성 레시피에서 쓰는 동안은 사용중지 처리(완전삭제 아님)', r.json?.mode === 'deactivated', JSON.stringify(r.json));

  await api('PUT', `/materials/${delTestMatId}`, { name: 'TEST_QA_DELCHECK_MAT', unit: 'kg', is_active: 1 }); // 다음 검사를 위해 재활성화
  await api('DELETE', `/recipes/${delTestRecipeId}`); // 레시피 '삭제'(실제로는 is_active=0, recipe_materials 행은 남음)

  r = await api('DELETE', `/materials/${delTestMatId}`);
  check(
    '원료 삭제: 참조하던 레시피를 삭제한 뒤에는 완전삭제됨(비활성 레시피의 남은 참조는 무시)',
    r.json?.mode === 'deleted',
    JSON.stringify(r.json)
  );
  r = await api('GET', '/materials?include_inactive=1');
  check('원료 삭제: 완전삭제 후 목록에서도 사라짐', !(r.json || []).some((m) => m.id === delTestMatId), JSON.stringify(r.json?.find((m) => m.id === delTestMatId)));

  // ---------- 시편번호 서버 자동발급(YYMMDD_순번) - 동시 저장·재시도에도 중복 방지, 삭제해도 재사용 안 함 ----------
  // 날짜별 카운터는 삭제로도 줄어들지 않으므로(의도된 동작), 같은 날짜를 재실행 때마다 또 쓰면 "_1부터
  // 시작"같은 단정이 실행 횟수에 따라 달라진다 - 실행마다 거의 항상 다른 미래 가짜 날짜를 만들어 쓴다.
  const snBaseMs = Date.UTC(2090, 0, 1) + (Date.now() % 3650) * 86400000;
  const toDateStr = (ms) => new Date(ms).toISOString().slice(0, 10);
  const toYymmddStr = (dateStr) => dateStr.slice(2, 4) + dateStr.slice(5, 7) + dateStr.slice(8, 10);
  const snDate = toDateStr(snBaseMs);
  const snYymmdd = toYymmddStr(snDate);
  const snOtherDateStr = toDateStr(snBaseMs + 86400000);
  const snOtherYymmdd = toYymmddStr(snOtherDateStr);

  const snFirst = await api('POST', '/production', { production_date: snDate, product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS });
  check('시편번호 자동발급: YYMMDD_순번 형식, 첫 저장은 _1', snFirst.status === 201 && snFirst.json?.specimen_no === `${snYymmdd}_1`, JSON.stringify(snFirst.json));
  const snSecond = await api('POST', '/production', { production_date: snDate, product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS });
  check('시편번호 자동발급: 같은 날짜 두 번째 저장은 _2로 증가', snSecond.json?.specimen_no === `${snYymmdd}_2`, JSON.stringify(snSecond.json));

  // 동시(병렬) 저장 요청에도 서로 다른 번호가 배정되는지 - 서버의 원자적 SQL(RETURNING)로 보장된다.
  const concurrentResults = await Promise.all(
    Array.from({ length: 5 }, () => api('POST', '/production', { production_date: snDate, product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS }))
  );
  const concurrentNos = concurrentResults.map((r) => r.json?.specimen_no);
  check('시편번호 자동발급: 동시 저장 5건 모두 성공해 서로 다른 번호 배정(중복·누락 없음)', concurrentNos.every(Boolean) && new Set(concurrentNos).size === 5, JSON.stringify(concurrentNos));
  check('시편번호 자동발급: 동시 저장도 끊김 없이 이어서 순번 부여(_3~_7)', concurrentNos.every((n) => new RegExp(`^${snYymmdd}_[3-7]$`).test(n)), JSON.stringify(concurrentNos));

  // 수정(PUT)에서 다른 값을 보내도 서버가 기존 번호를 그대로 유지한다(발포일이 바뀌어도 과거 식별자 자동변경 안 함).
  const putRes = await api('PUT', `/production/${snFirst.json.id}`, { production_date: snOtherDateStr, product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS, specimen_no: '999999_9' });
  check('시편번호 자동발급: 수정 요청이 다른 번호를 보내도 거부/무시하고 성공', putRes.status === 200, JSON.stringify(putRes.json));
  const snFirstAfterPut = await api('GET', `/production/${snFirst.json.id}`);
  check('시편번호 자동발급: 발포일을 바꿔도 시편번호는 그대로(화면에서만 불일치 안내)', snFirstAfterPut.json?.specimen_no === `${snYymmdd}_1`, JSON.stringify(snFirstAfterPut.json));

  // 다른 날짜는 독립된 카운터를 쓴다.
  const snOtherDate = await api('POST', '/production', { production_date: snOtherDateStr, product_type: 'TEST_QA', worker: TEST_QA_WORKER, materials: TEST_QA_MATERIALS });
  check('시편번호 자동발급: 다른 날짜는 독립적으로 _1부터 시작', snOtherDate.json?.specimen_no === `${snOtherYymmdd}_1`, JSON.stringify(snOtherDate.json));

  await api('DELETE', `/production/${snFirst.json.id}`);
  await api('DELETE', `/production/${snSecond.json.id}`);
  for (const r of concurrentResults) await api('DELETE', `/production/${r.json.id}`);
  await api('DELETE', `/production/${snOtherDate.json.id}`);

  // ---------- 원료 수정 화면: 사용 현황(impact) 조회 + 수정 시 레시피/생산기록에 실시간 반영되는지 ----------
  const impMatId = await findOrCreateMaterial('TEST_QA_IMPACT_MAT');
  const impRecipeId = (await api('POST', '/recipes', { product_type: 'TEST_QA', category: 'IMPACT', version_label: `${Date.now()}`, materials: [{ material_id: impMatId, amount: 10 }] })).json?.id;
  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_IMPACT_PROD',
    materials: [{ material_id: impMatId, amount: 5 }],
  });
  const impProdId = r.json?.id;
  check('원료 수정 확인용: 생산기록 저장 성공', r.status === 201 && !!impProdId, JSON.stringify(r.json));

  r = await api('GET', `/materials/${impMatId}/impact`);
  check(
    '원료 수정 확인: 사용 현황에 레시피·생산기록이 모두 잡힘',
    r.json?.recipes?.some((x) => x.id === impRecipeId) && r.json?.productions?.some((x) => x.id === impProdId),
    JSON.stringify(r.json)
  );

  // 이름을 바꾸면(관리자 수정 시 '일괄 변경'을 선택한 것과 동일한 동작) 레시피·생산기록 조회에도 즉시 반영되는지
  await api('PUT', `/materials/${impMatId}`, { name: 'TEST_QA_IMPACT_MAT_RENAMED', unit: 'kg' });
  r = await api('GET', `/recipes/${impRecipeId}`);
  check('원료 수정: 레시피에서도 바뀐 원료명이 즉시 보임', r.json?.materials?.some((x) => x.material_name === 'TEST_QA_IMPACT_MAT_RENAMED'), JSON.stringify(r.json?.materials));
  r = await api('GET', `/production/${impProdId}`);
  check('원료 수정: 생산기록에서도 바뀐 원료명이 즉시 보임', r.json?.materials?.some((x) => x.material_name === 'TEST_QA_IMPACT_MAT_RENAMED'), JSON.stringify(r.json?.materials));

  // 레시피를 비활성화(삭제)하면 사용 현황에서는 더 이상 '사용 중'으로 잡히지 않아야 함(생산기록은 계속 잡힘)
  await api('DELETE', `/recipes/${impRecipeId}`);
  r = await api('GET', `/materials/${impMatId}/impact`);
  check(
    '원료 수정 확인: 레시피를 비활성화하면 사용 현황에서 빠지고, 생산기록은 계속 남음',
    !r.json?.recipes?.some((x) => x.id === impRecipeId) && r.json?.productions?.some((x) => x.id === impProdId),
    JSON.stringify(r.json)
  );

  await api('DELETE', `/production/${impProdId}`);
  await api('DELETE', `/materials/${impMatId}`);

  // ---------- 레시피명 자동 생성(제품구분_구분_버전) ----------
  const nameVer = `V${Date.now() % 100000}`;
  r = await api('POST', '/recipes', { product_type: 'TEST_QA', category: '테스트', version_label: nameVer, materials: [] });
  const autoNameRecipeId = r.json?.id;
  r = await api('GET', `/recipes/${autoNameRecipeId}`);
  check('레시피명 자동: 제품구분_구분_버전으로 저장됨', r.json?.name === `TEST_QA_테스트_${nameVer}`, JSON.stringify(r.json?.name));
  r = await api('POST', '/recipes', { product_type: '', category: '여름', version_label: 'V1', materials: [] });
  check('레시피명 자동: 제품구분이 없으면 400 거부', r.status === 400, JSON.stringify(r.json));

  // ---------- 레시피별 하위 항목 수정은 다른 레시피·기준값에 영향을 주지 않아야 함 ----------
  const subParent = await findOrCreateMaterial('TEST_QA_SUB_PARENT');
  const subC1 = await findOrCreateMaterial('TEST_QA_SUB_C1');
  const subC2 = await findOrCreateMaterial('TEST_QA_SUB_C2');
  await api('PUT', `/materials/${subParent}/components`, { components: [{ material_id: subC1, amount: 70, unit: 'g' }, { material_id: subC2, amount: 30, unit: 'g' }] });
  const subR1 = (await api('POST', '/recipes', { product_type: 'TEST_QA', category: 'A', version_label: `S${Date.now() % 100000}`, materials: [{ material_id: subParent, amount: 100 }], sub_overrides: [{ material_id: subParent, components: [{ material_id: subC1, amount: 10, unit: 'g' }] }] })).json?.id;
  const subR2 = (await api('POST', '/recipes', { product_type: 'TEST_QA', category: 'B', version_label: `S${Date.now() % 100000}`, materials: [{ material_id: subParent, amount: 100 }] })).json?.id;
  r = await api('GET', `/recipes/${subR1}`);
  check('레시피 하위 수정: 해당 레시피에는 수정값이 저장됨', r.json?.sub_overrides?.some((o) => o.material_id === subParent && o.components.length === 1 && o.components[0].amount === 0.01), JSON.stringify(r.json?.sub_overrides));
  r = await api('GET', `/recipes/${subR2}`);
  check('레시피 하위 수정: 다른 레시피에는 수정값이 전혀 없음', (r.json?.sub_overrides || []).length === 0, JSON.stringify(r.json?.sub_overrides));
  r = await api('GET', `/materials/${subParent}`);
  check('레시피 하위 수정: 기준값(설정)은 그대로 2개 구성', r.json?.components?.length === 2 && r.json.components.find((x) => x.component_material_id === subC1)?.amount === 0.07, JSON.stringify(r.json?.components));

  // 레시피를 다시 저장할 때 sub_overrides를 빼면(구버전 클라이언트) 기존 레시피별 수정값은 유지되어야 함
  await api('PUT', `/recipes/${subR1}`, { product_type: 'TEST_QA', category: 'A', version_label: 'keep', materials: [{ material_id: subParent, amount: 100 }] });
  r = await api('GET', `/recipes/${subR1}`);
  check('레시피 하위 수정: sub_overrides가 없는 저장은 기존 수정값을 지우지 않음', r.json?.sub_overrides?.length === 1, JSON.stringify(r.json?.sub_overrides));

  // 하위 항목을 모두 비운 상태(표식)도 기준값과 구분되어 저장돼야 함
  await api('PUT', `/recipes/${subR2}`, { product_type: 'TEST_QA', category: 'B', version_label: 'empty', materials: [{ material_id: subParent, amount: 100 }], sub_overrides: [{ material_id: subParent, components: [] }] });
  r = await api('GET', `/recipes/${subR2}`);
  check('레시피 하위 수정: 모두 비운 상태는 빈 목록으로 저장되어 기준값과 구분됨', r.json?.sub_overrides?.some((o) => o.material_id === subParent && o.components.length === 0), JSON.stringify(r.json?.sub_overrides));

  // 레시피 내 순환(P->C1 을 레시피에서 설정했는데 C1이 P로 돌아오는 경우) 거부, 기존 수정값 보존
  r = await api('PUT', `/recipes/${subR1}`, { product_type: 'TEST_QA', category: 'A', version_label: 'cyc', materials: [{ material_id: subParent, amount: 100 }, { material_id: subC1, amount: 5 }], sub_overrides: [{ material_id: subC1, components: [{ material_id: subParent, amount: 1 }] }, { material_id: subParent, components: [{ material_id: subC1, amount: 10 }] }] });
  check('레시피 하위 수정: 레시피 안의 순환 구성 저장 거부(400)', r.status === 400, JSON.stringify(r.json));
  r = await api('GET', `/recipes/${subR1}`);
  check('레시피 하위 수정: 순환 거부 후 기존 수정값 보존', r.json?.sub_overrides?.some((o) => o.material_id === subParent), JSON.stringify(r.json?.sub_overrides));

  await api('DELETE', `/recipes/${subR1}`);
  await api('DELETE', `/recipes/${subR2}`);
  await api('DELETE', `/recipes/${autoNameRecipeId}`);
  await api('PUT', `/materials/${subParent}/components`, { components: [] });
  await api('DELETE', `/materials/${subParent}`);
  await api('DELETE', `/materials/${subC1}`);
  await api('DELETE', `/materials/${subC2}`);

  // ---------- 생산기록(빠른 시편 기록 포함)별 하위 항목 수정은 다른 생산기록·레시피·기준값에 영향을 주지 않아야 함 ----------
  const psParent = await findOrCreateMaterial('TEST_QA_PS_PARENT');
  const psC1 = await findOrCreateMaterial('TEST_QA_PS_C1');
  const psC2 = await findOrCreateMaterial('TEST_QA_PS_C2');
  await api('PUT', `/materials/${psParent}/components`, { components: [{ material_id: psC1, amount: 70, unit: 'g' }, { material_id: psC2, amount: 30, unit: 'g' }] });

  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_PS1',
    materials: [{ material_id: psParent, amount: 100 }],
    sub_overrides: [{ material_id: psParent, components: [{ material_id: psC1, amount: 10, unit: 'g' }] }],
  });
  const psProd1 = r.json?.id;
  check('생산기록 하위 수정: 중복/순환 없는 정상 저장 성공', r.status === 201 && !!psProd1, JSON.stringify(r.json));

  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_PS2', materials: [{ material_id: psParent, amount: 100 }] });
  const psProd2 = r.json?.id;

  r = await api('GET', `/production/${psProd1}`);
  check('생산기록 하위 수정: 이 기록에만 수정값 저장됨', r.json?.sub_overrides?.some((o) => o.material_id === psParent && o.components[0]?.amount === 0.01), JSON.stringify(r.json?.sub_overrides));
  r = await api('GET', `/production/${psProd2}`);
  check('생산기록 하위 수정: 다른 생산기록에는 수정값 없음', (r.json?.sub_overrides || []).length === 0, JSON.stringify(r.json?.sub_overrides));
  r = await api('GET', `/materials/${psParent}`);
  check('생산기록 하위 수정: 원료 기준값은 그대로 유지', r.json?.components?.length === 2, JSON.stringify(r.json?.components));

  // 중복 하위 원료 입력은 500이 아닌 400
  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_PS_DUP',
    materials: [{ material_id: psParent, amount: 100 }],
    sub_overrides: [{ material_id: psParent, components: [{ material_id: psC1, amount: 1 }, { material_id: psC1, amount: 2 }] }],
  });
  check('생산기록 하위 수정: 중복 하위 원료 입력 400 거부(500 아님)', r.status === 400, JSON.stringify(r.json));

  // PUT에서 sub_overrides를 빼면 기존 수정값 유지
  await api('PUT', `/production/${psProd1}`, { production_date: '2026-09-01', product_type: 'TEST_QA', worker: TEST_QA_WORKER, lot: 'TEST_QA_PS1', materials: [{ material_id: psParent, amount: 100 }] });
  r = await api('GET', `/production/${psProd1}`);
  check('생산기록 하위 수정: sub_overrides 없는 저장은 기존 수정값 보존', r.json?.sub_overrides?.length === 1, JSON.stringify(r.json?.sub_overrides));

  // 원료 사용 현황(impact)에 생산기록별 하위 수정값도 반영되는지
  r = await api('GET', `/materials/${psC1}/impact`);
  check('원료 사용 현황: 생산기록의 하위 항목 수정값도 포함됨', r.json?.productions?.some((p) => p.id === psProd1), JSON.stringify(r.json));

  await api('DELETE', `/production/${psProd1}`);
  await api('DELETE', `/production/${psProd2}`);
  await api('PUT', `/materials/${psParent}/components`, { components: [] });
  await api('DELETE', `/materials/${psParent}`);
  await api('DELETE', `/materials/${psC1}`);
  await api('DELETE', `/materials/${psC2}`);

  // ---------- 총량/액비 배합 계산(순수함수) ----------
  check('blend: 메모에서 100:45 추출', extractRatioCandidate('액비 100 : 45 사용') === 45);
  check('blend: 서로 다른 후보가 여럿이면 추측하지 않음(null)', extractRatioCandidate('100:45, 100:50') === null);
  check('blend: 같은 값이 중복이면 그 값 하나로 인식', extractRatioCandidate('100:45 그리고 100 : 45') === 45);
  check('blend: 패턴이 없으면 null', extractRatioCandidate('일반 메모입니다') === null);

  const matsForDerive = [
    { name: 'P', amount: 70, unit: 'kg', role: 'Polyol' },
    { name: 'M', amount: 30, unit: 'kg', role: 'MDI' },
  ];
  const derived = deriveFromMaterials(matsForDerive);
  check('blend: 원료 기준 총량/액비 역산', derived && derived.totalKg === 100 && Math.abs(derived.liquidRatioMdi - 42.857) < 0.01, JSON.stringify(derived));

  const matsUnclassified = [
    { name: 'P', amount: 70, unit: 'kg', role: 'Polyol' },
    { name: 'X', amount: 10, unit: 'kg', role: '' },
  ];
  check('blend: 배합군 미분류 원료가 있으면 오류', !!deriveFromMaterials(matsUnclassified)?.error);

  const recalc = recalcFromTotalRatio(matsForDerive, 200, 42.857142857142854);
  check(
    'blend: 총량/액비로 재계산해도 배합군 내부 비율 유지',
    recalc.results?.length === 2 && Math.abs(recalc.results[0].amount - 140) < 0.01 && Math.abs(recalc.results[1].amount - 60) < 0.01,
    JSON.stringify(recalc)
  );
  check('blend: 총 중량이 0 이하이면 거부', !!recalcFromTotalRatio(matsForDerive, 0, 50).error);

  const mixedUnits = [
    { name: 'P', amount: 70000, unit: 'g', role: 'Polyol' },
    { name: 'M', amount: 30, unit: 'kg', role: 'MDI' },
  ];
  const mixedDerived = deriveFromMaterials(mixedUnits);
  check('blend: g/kg 혼합 단위로도 총량 계산', mixedDerived && mixedDerived.totalKg === 100, JSON.stringify(mixedDerived));

  const ref = referenceTotals(matsForDerive);
  check('blend: [블럭 배합 계산] 기준 POL/MDI 총량', ref.polKg === 70 && ref.mdiKg === 30 && ref.totalKg === 100, JSON.stringify(ref));
  const scaled = scaleReference(ref, 200);
  check('blend: 목표중량÷기준총량 비율로 스케일', scaled.polKg === 140 && scaled.mdiKg === 60, JSON.stringify(scaled));

  // 반올림 후 POL+MDI 합이 총 중량과 정확히 일치하는지(잔여 오차 처리) - 나눗셈이 딱 안 맞는 값으로 검증.
  const residualMats = [
    { name: 'P', amount: 1, unit: 'kg', role: 'Polyol' },
    { name: 'M', amount: 1, unit: 'kg', role: 'MDI' },
  ];
  const residualRecalc = recalcFromTotalRatio(residualMats, 1, 33.333333333);
  check(
    'blend: 반올림 후 POL+MDI 합이 총 중량과 정확히 일치',
    residualRecalc.polKg + residualRecalc.mdiKg === 1 && Math.round((residualRecalc.polKg + residualRecalc.mdiKg) * 10000) === 10000,
    JSON.stringify(residualRecalc)
  );
  const residualRef = referenceTotals(residualMats);
  const residualScaled = scaleReference(residualRef, 1);
  check('blend: [블럭 배합 계산]도 반올림 후 POL+MDI 합이 목표중량과 일치', residualScaled.polKg + residualScaled.mdiKg === round4(1), JSON.stringify(residualScaled));
  function round4(n) { return Math.round(n * 10000) / 10000; }

  // ---------- [배합표] 테스트 발포 시작: 레시피 기준 배합을 테스트 총 원료량(1.5kg/2kg)으로 환산 ----------
  // matsForDerive는 POL 70kg : MDI 30kg(액비 42.857...) 기준 - '1.5kg'/'2kg' 같은 이름에서 추정하지 않고
  // 레시피의 실제 기준 배합 비율로 정확히 환산되는지 확인한다.
  const testScaled15 = scaleReference(ref, 1.5);
  check('테스트 발포: 총량 1.5kg 환산 - POL+MDI 합이 정확히 1.5kg', round4(testScaled15.polKg + testScaled15.mdiKg) === 1.5, JSON.stringify(testScaled15));
  const testRatio = 30 / 70 * 100;
  const testRecalc15 = recalcFromTotalRatio(matsForDerive, 1.5, testRatio);
  check(
    '테스트 발포: 총량 1.5kg - 원료별 환산량 합도 정확히 1.5kg(레시피 비율 유지)',
    round4(testRecalc15.polKg + testRecalc15.mdiKg) === 1.5,
    JSON.stringify(testRecalc15)
  );
  const testScaled2 = scaleReference(ref, 2);
  check('테스트 발포: 총량 2kg 환산 - POL+MDI 합이 정확히 2kg', round4(testScaled2.polKg + testScaled2.mdiKg) === 2, JSON.stringify(testScaled2));
  check(
    '테스트 발포: 총량 1.5kg·2kg 각각 레시피 액비(POL70:MDI30) 그대로 정확한 값으로 환산(POL 1.05/1.4, MDI 0.45/0.6)',
    testScaled15.polKg === 1.05 && testScaled15.mdiKg === 0.45 && testScaled2.polKg === 1.4 && testScaled2.mdiKg === 0.6,
    JSON.stringify({ at15: testScaled15, at2: testScaled2 })
  );

  // ---------- 높이 보정하기 ----------
  check('높이보정: 치수 미등록이면 차단', !!computeHeightCorrection({ widthCm: null, depthCm: null, densityKgM3: 45, heightCm: 1, baseWeightKg: 10 }).error);
  check('높이보정: 밀도 0 이하면 차단', !!computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 0, heightCm: 1, baseWeightKg: 10 }).error);
  check('높이보정: 밀도가 숫자가 아니면 차단', !!computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 'abc', heightCm: 1, baseWeightKg: 10 }).error);
  check('높이보정: 높이 보정값이 비거나 숫자가 아니면 차단', !!computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: '', baseWeightKg: 10 }).error);
  check('높이보정: 현재 목표중량(기준)이 없으면 차단', !!computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: 1, baseWeightKg: '' }).error);
  const hcUp = computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: 1, baseWeightKg: 10, factor: 1 });
  // 이론 중량 변화 = 45 * 100 * 210 * 1 / 1,000,000 = 0.945kg
  check('높이보정: 이론 중량 변화 = D×가로×세로×높이÷1,000,000', Math.abs(hcUp.theoreticalChangeKg - 0.945) < 1e-9, JSON.stringify(hcUp));
  check('높이보정: 보정 총량 = 현재 총량 + 보정량(계수1)', hcUp.roundedCorrectedTotalKg === round4(10 + 0.945), JSON.stringify(hcUp));
  const hcDown = computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: -1, baseWeightKg: 10, factor: 1 });
  check('높이보정: 음수 높이는 보정량도 음수(낮추기)', hcDown.correctionKg < 0, JSON.stringify(hcDown));
  const hcFactor2 = computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: 1, baseWeightKg: 10, factor: 2 });
  check('높이보정: 보정계수를 곱해 원료 보정량을 구함', Math.abs(hcFactor2.correctionKg - 0.945 * 2) < 1e-9, JSON.stringify(hcFactor2));
  check('높이보정: 보정 총량이 0 이하가 되면 차단', !!computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: -100, baseWeightKg: 1, factor: 1 }).error);
  // 반복 적용 방지: 같은 baseWeightKg(보정 전 기준)로 다시 계산해도 같은 결과가 나와야 한다(호출부가 기준을 고정해서 넘기는 전제).
  check('높이보정: 같은 기준으로 같은 보정을 다시 계산해도 결과가 누적되지 않음(동일 결과)', computeHeightCorrection({ widthCm: 100, depthCm: 210, densityKgM3: 45, heightCm: 1, baseWeightKg: 10, factor: 1 }).roundedCorrectedTotalKg === hcUp.roundedCorrectedTotalKg);

  // ---------- 품질검사: 합불 판정안(필수=밀도·경도·외관만, 제품별 승인 규격 기반, 자동 합격 금지 조건 포함) ----------
  const qVerdictItems = [
    { key: 'density', label: '밀도', unit: 'kg/m3', data_type: 'number', is_active: 1, is_required: 1 },
    { key: 'hardness', label: '경도', unit: null, data_type: 'number', is_active: 1, is_required: 1 },
    { key: 'appearance', label: '외관', unit: null, data_type: 'issue_check', is_active: 1, is_required: 1 },
    { key: 'sag_factor', label: 'Sag Factor', unit: null, data_type: 'number', is_active: 1, is_required: 0 },
    { key: 'shrinkage', label: '수축', unit: null, data_type: 'issue_check', is_active: 1, is_required: 0 },
  ];
  const qSpecs = [
    { product_type: 'TEST_QA_PRODUCT', item_key: 'density', min_value: 10, max_value: 20 },
    { product_type: 'TEST_QA_PRODUCT', item_key: 'hardness', min_value: 5, max_value: 15 },
    { product_type: 'TEST_QA_PRODUCT', item_key: 'sag_factor', min_value: 0, max_value: 20 },
  ];
  const qCompleteVals = { density: 15, hardness: 10, appearance: '이상 없음' };
  check(
    '판정안: 밀도·경도·외관이 모두 채워지고 규격 내면 완료+합격',
    computeProposedVerdict({ items: qVerdictItems, values: qCompleteVals, productType: 'TEST_QA_PRODUCT', specs: qSpecs }).complete === true
      && computeProposedVerdict({ items: qVerdictItems, values: qCompleteVals, productType: 'TEST_QA_PRODUCT', specs: qSpecs }).verdict === '합격'
  );
  const vMissingDensity = computeProposedVerdict({ items: qVerdictItems, values: { ...qCompleteVals, density: '' }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 밀도 미입력이면 미완료(complete=false)+판정안 없음+이유 포함', vMissingDensity.complete === false && vMissingDensity.verdict === null && vMissingDensity.reasons.length > 0);
  const vUnconfirmedAppearance = computeProposedVerdict({ items: qVerdictItems, values: { ...qCompleteVals, appearance: '' }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 외관 미확인(빈값)이면 미완료', vUnconfirmedAppearance.complete === false);
  const vNoSpec = computeProposedVerdict({ items: qVerdictItems, values: qCompleteVals, productType: 'TEST_QA_NOSPEC_PRODUCT', specs: qSpecs });
  check(
    '판정안: 승인 규격이 등록되지 않아도 필수값이 입력되어 있으면 완료+합격 가능(참고 안내만 포함)',
    vNoSpec.complete === true && vNoSpec.verdict === '합격' && vNoSpec.reasons.some((r) => r.includes('승인 규격'))
  );
  const vOutOfSpec = computeProposedVerdict({ items: qVerdictItems, values: { ...qCompleteVals, density: 25 }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 필수 숫자 항목이 승인 규격을 벗어나면 완료+불합격', vOutOfSpec.complete === true && vOutOfSpec.verdict === '불합격');
  const vAppearanceIssue = computeProposedVerdict({ items: qVerdictItems, values: { ...qCompleteVals, appearance: '이상 있음::모서리 수축' }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 외관 이상 있음이면 완료 상태지만 불합격', vAppearanceIssue.complete === true && vAppearanceIssue.verdict === '불합격');
  const vOptionalEmpty = computeProposedVerdict({ items: qVerdictItems, values: qCompleteVals, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 추가 검사(sag_factor·shrinkage)가 비어있어도 완료+합격 가능', vOptionalEmpty.complete === true && vOptionalEmpty.verdict === '합격');
  const vOptionalOutOfSpec = computeProposedVerdict({ items: qVerdictItems, values: { ...qCompleteVals, sag_factor: 25 }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 입력한 추가 검사 항목이 규격을 벗어나면 완료는 유지하되 불합격으로 반영', vOptionalOutOfSpec.complete === true && vOptionalOutOfSpec.verdict === '불합격');
  const vOptionalIssue = computeProposedVerdict({ items: qVerdictItems, values: { ...qCompleteVals, shrinkage: '이상 있음' }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 입력한 추가 검사(이상유무) 항목의 이상도 판정에 반영', vOptionalIssue.complete === true && vOptionalIssue.verdict === '불합격');
  const vInactive = computeProposedVerdict({ items: qVerdictItems.map((i) => (i.key === 'hardness' ? { ...i, is_active: 0 } : i)), values: { density: 15, appearance: '이상 없음' }, productType: 'TEST_QA_PRODUCT', specs: qSpecs });
  check('판정안: 비활성(is_active=0) 필수 항목은 판정 대상에서 제외', vInactive.complete === true && vInactive.verdict === '합격');

  // ---------- 품질검사: 외관 등 이상유무 항목(미확인/이상 없음/이상 있음) ----------
  check('이상유무: 빈 값은 state도 detail도 빈 문자열', JSON.stringify(splitIssueValue('')) === JSON.stringify({ state: '', detail: '' }));
  check('이상유무: 상세 없이 저장(구분자 없음)', splitIssueValue('이상 없음').state === '이상 없음' && splitIssueValue('이상 없음').detail === '');
  check('이상유무: 이상 있음 + 상세는 구분자로 합쳐 저장', joinIssueValue('이상 있음', '모서리 수축') === '이상 있음::모서리 수축');
  check('이상유무: 저장된 값을 다시 분리하면 원래 state·detail로 복원', JSON.stringify(splitIssueValue(joinIssueValue('이상 있음', '모서리 수축'))) === JSON.stringify({ state: '이상 있음', detail: '모서리 수축' }));
  check('이상유무: 이상 없음/미확인은 상세가 있어도 버리고 state만 저장(상세는 이상 있음일 때만)', joinIssueValue('이상 없음', '아무거나') === '이상 없음');
  check('이상유무: 기존 자유 텍스트(세 상태 중 하나가 아님)는 legacy로 식별되어 보존 대상', isLegacyIssueText('경미한 수축 발견') === true);
  check('이상유무: 세 상태 중 하나는 legacy 아님', isLegacyIssueText('이상 없음') === false && isLegacyIssueText('') === false);

  // ---------- 원자재 환산 총계(출처별 기준 kg, H2O 17→19kg 변경 시나리오) ----------
  const bomA = [{ component_name: 'H2O', component_material_id: 901, amount: 17, unit: 'kg' }, { component_name: 'Add1', component_material_id: 902, amount: 83, unit: 'kg' }];
  const bomB = [{ component_name: 'H2O', component_material_id: 901, amount: 20, unit: 'kg' }, { component_name: 'Add2', component_material_id: 903, amount: 80, unit: 'kg' }];
  const rawMatRows = [
    { material_id: 11, name: 'ParentA', amount: 100, unit: 'kg' },
    { material_id: 12, name: 'ParentB', amount: 100, unit: 'kg' },
  ];
  const detailed = computeRawTotalsDetailed(rawMatRows, { 11: bomA, 12: bomB });
  const h2oRow = detailed.rows.find((r) => r.name === 'H2O');
  check('원자재 환산 총계: 같은 원자재가 두 원료에서 나오면 실제 환산량은 합산(17+20=37)', h2oRow?.amount === 37, JSON.stringify(h2oRow));
  check(
    '원자재 환산 총계: 기준(정의) kg는 출처별로 따로 보존(단순 합산하지 않음)',
    h2oRow?.sources.length === 2 && h2oRow.sources.some((s) => s.baseAmount === 17) && h2oRow.sources.some((s) => s.baseAmount === 20),
    JSON.stringify(h2oRow?.sources)
  );
  // ParentA의 H2O 기준을 17->19로 바꾼다 - ParentB 쪽 출처는 영향 없어야 한다(복원하면 37로 되돌아감).
  const bomA19 = [{ component_name: 'H2O', component_material_id: 901, amount: 19, unit: 'kg' }, { component_name: 'Add1', component_material_id: 902, amount: 81, unit: 'kg' }];
  const detailed19 = computeRawTotalsDetailed(rawMatRows, { 11: bomA19, 12: bomB });
  const h2oRow19 = detailed19.rows.find((r) => r.name === 'H2O');
  check('원자재 환산 총계: 한쪽 기준만 17→19로 바뀌면 합계도 그만큼만 변함(37→39)', h2oRow19?.amount === 39, JSON.stringify(h2oRow19));
  const sourceB19 = h2oRow19.sources.find((s) => s.parentMaterialId === 12);
  check('원자재 환산 총계: 바뀌지 않은 쪽(ParentB) 출처는 그대로(기준 20, 환산 20)', sourceB19?.baseAmount === 20 && sourceB19?.scaledAmount === 20, JSON.stringify(sourceB19));
  const detailedRestored = computeRawTotalsDetailed(rawMatRows, { 11: bomA, 12: bomB });
  check('원자재 환산 총계: 19→17로 복원하면 합계도 37로 되돌아감', detailedRestored.rows.find((r) => r.name === 'H2O')?.amount === 37);

  // ---------- Plus Code(Open Location Code) 디코드 - 표준 알고리즘, 축약형은 지원하지 않음 ----------
  const sampleDecoded = decodePlusCode('7FG49QCJ+2V');
  check('Plus Code: 전체 코드 디코드 성공(위도·경도 반환)', typeof sampleDecoded.latitude === 'number' && typeof sampleDecoded.longitude === 'number', JSON.stringify(sampleDecoded));
  check('Plus Code: 축약형(지역 접두부 없음)은 거부(기준 위치 필요 - GPS로 대체하지 않음)', !!decodePlusCode('CJ2P+2V').error);
  check('Plus Code: "+" 없는 입력은 거부', !!decodePlusCode('7FG49QCJ2V').error);
  check('Plus Code: 올바르지 않은 문자는 거부', !!decodePlusCode('7FG49QCI+2V').error); // 'I'는 알파벳에 없음
  check('Plus Code: 빈 입력은 거부', !!decodePlusCode('').error);

  // ---------- 원료 중량 kg 고정 + 0.0001kg 정밀도 ----------
  check('단위: 0.0001kg 정밀도는 허용', validateWeightAmount(0.0001) === null);
  check('단위: 소수 5자리(더 정밀한 값)는 조용히 반올림하지 않고 안내', !!validateWeightAmount(1.23456));
  check('단위: 음수는 거부', !!validateWeightAmount(-0.0001));
  check('단위: 0은 허용(빈값과 구분)', validateWeightAmount(0) === null);
  check('단위: 빈값은 필수 아니면 허용', validateWeightAmount('') === null);
  check('단위: formatKg - 0.0001kg 미만의 양수는 "0.0001kg 미만" 안내', formatKg(0.00005) === '0.0001kg 미만');
  check('단위: formatKg - 정확히 0은 "0 kg"', formatKg(0) === '0 kg');
  check('단위: formatKg - 일반 값은 소수 4자리까지', formatKg(1.5) === '1.5 kg');
  check('단위: fixedWeightUnit - g/kg/t는 kg로 고정', fixedWeightUnit('g') === 'kg' && fixedWeightUnit('kg') === 'kg' && fixedWeightUnit('t') === 'kg' && fixedWeightUnit('') === 'kg');
  check('단위: fixedWeightUnit - 질량이 아닌 단위(부피/개수)는 그대로 둠', fixedWeightUnit('ml') === 'ml' && fixedWeightUnit('개') === '개');
  check('단위: isNonMassUnit - kg/빈값은 false, 부피/개수는 true', !isNonMassUnit('kg') && !isNonMassUnit('') && isNonMassUnit('ml') && isNonMassUnit('개'));

  // 한국시간 표시 형식: YYYY_MM_DD(요일) HH:mm:ss (24시간제, 초 단위)
  const kstSample = formatKstDisplay('2026-10-08T05:05:09.000Z'); // UTC 05:05:09 -> KST 14:05:09(목요일)
  check('한국시간 표시: YYYY_MM_DD(요일) HH:mm:ss 형식', kstSample === '2026_10_08(목요일) 14:05:09', kstSample);
  check('한국시간 표시: 형식 정규식 일치', /^\d{4}_\d{2}_\d{2}\(.+요일\) \d{2}:\d{2}:\d{2}$/.test(formatKstDisplay()));

  // ---------- 레시피 총량/액비 저장(서버) + 블럭 배합 PNG 다운로드 기록 ----------
  const bpolId = await findOrCreateMaterial('TEST_QA_BLEND_POL');
  const bmdiId = await findOrCreateMaterial('TEST_QA_BLEND_MDI');
  const baddId = await findOrCreateMaterial('TEST_QA_BLEND_ADD');

  let br = await api('POST', '/recipes', {
    product_type: 'TEST_QA', version_label: `BLEND_${Date.now()}`,
    total_weight_kg: 100, liquid_ratio_mdi: 42.857,
    materials: [
      { material_id: bpolId, amount: 70, unit: 'kg', role: 'Polyol' },
      { material_id: bmdiId, amount: 30, unit: 'kg', role: 'MDI' },
      { material_id: baddId, amount: 5, unit: 'kg', calc_group: 'pol' },
    ],
  });
  check('레시피 총량/액비: 생성 성공', br.status === 201, JSON.stringify(br.json));
  const blendRecipeId = br.json.id;

  br = await api('GET', `/recipes/${blendRecipeId}`);
  check('레시피 총량/액비: 조회 시 total_weight_kg 반영', br.json?.total_weight_kg === 100, JSON.stringify(br.json));
  check('레시피 총량/액비: 조회 시 liquid_ratio_mdi 반영', Math.abs((br.json?.liquid_ratio_mdi ?? 0) - 42.857) < 0.001);
  check(
    '레시피 총량/액비: 역할 없는 원료의 계산용 배합군(calc_group) 저장됨',
    br.json?.materials?.find((m) => m.material_id === baddId)?.calc_group === 'pol',
    JSON.stringify(br.json?.materials)
  );

  br = await api('POST', '/recipes', { product_type: 'TEST_QA', version_label: `BLEND_BAD_${Date.now()}`, total_weight_kg: 0, materials: [] });
  check('레시피 총량/액비: 총 중량 0은 거부', br.status === 400, JSON.stringify(br.json));
  br = await api('POST', '/recipes', { product_type: 'TEST_QA', version_label: `BLEND_NEG_${Date.now()}`, total_weight_kg: -5, materials: [] });
  check('레시피 총량/액비: 음수 총 중량 거부', br.status === 400, JSON.stringify(br.json));
  br = await api('POST', '/recipes', { product_type: 'TEST_QA', version_label: `BLEND_PREC_${Date.now()}`, total_weight_kg: 1.23456, materials: [] });
  check('레시피 총량/액비: 0.0001kg보다 정밀한 총 중량은 거부(조용히 반올림하지 않음)', br.status === 400, JSON.stringify(br.json));

  // 원료 투입량도 0.0001kg 단위를 벗어나면 서버에서 거부
  br = await api('POST', '/recipes', {
    product_type: 'TEST_QA', version_label: `BLEND_PREC2_${Date.now()}`,
    materials: [{ material_id: bpolId, amount: 1.23456, unit: 'kg', role: 'Polyol' }],
  });
  check('레시피 원료 투입량: 0.0001kg보다 정밀하면 거부', br.status === 400, JSON.stringify(br.json));

  // 혹시 구버전 클라이언트가 g 단위로 보내도(단위 선택칸이 사라졌지만 방어적으로) 서버가 kg로 환산해 저장한다.
  br = await api('POST', '/recipes', {
    product_type: 'TEST_QA', version_label: `BLEND_G_${Date.now()}`,
    materials: [{ material_id: bpolId, amount: 500, unit: 'g', role: 'Polyol' }],
  });
  check('레시피 원료 투입량: g로 보내도 서버가 kg로 환산 저장', br.status === 201, JSON.stringify(br.json));
  const gRecipeId = br.json?.id;
  br = await api('GET', `/recipes/${gRecipeId}`);
  const gRow = br.json?.materials?.find((m) => m.material_id === bpolId);
  check('레시피 원료 투입량: g->kg 환산 결과 확인(500g = 0.5kg)', gRow?.amount === 0.5 && gRow?.unit === 'kg', JSON.stringify(gRow));
  await api('DELETE', `/recipes/${gRecipeId}`);

  br = await api('PUT', `/recipes/${blendRecipeId}`, {
    product_type: 'TEST_QA', version_label: `BLEND_${Date.now()}`,
    total_weight_kg: 120, liquid_ratio_mdi: 50,
    materials: [
      { material_id: bpolId, amount: 80, unit: 'kg', role: 'Polyol' },
      { material_id: bmdiId, amount: 40, unit: 'kg', role: 'MDI' },
    ],
  });
  check('레시피 총량/액비: 수정 성공', br.status === 200, JSON.stringify(br.json));
  br = await api('GET', `/recipes/${blendRecipeId}`);
  check('레시피 총량/액비: 수정 후 값 갱신', br.json?.total_weight_kg === 120 && br.json?.liquid_ratio_mdi === 50, JSON.stringify(br.json));

  // ---------- 레시피 사이즈별 목표 총량(S/SS/Q/K_KK) - [블럭 배합 계산] 자동 적용의 데이터 원본 ----------
  br = await api('PUT', `/recipes/${blendRecipeId}`, {
    product_type: 'TEST_QA', version_label: `BLEND_${Date.now()}`,
    size_target_s: 0, materials: [],
  });
  check('사이즈별 목표 총량: 0은 거부(양수만 허용)', br.status === 400, JSON.stringify(br.json));
  br = await api('PUT', `/recipes/${blendRecipeId}`, {
    product_type: 'TEST_QA', version_label: `BLEND_${Date.now()}`,
    size_target_s: -1, materials: [],
  });
  check('사이즈별 목표 총량: 음수는 거부', br.status === 400, JSON.stringify(br.json));
  br = await api('PUT', `/recipes/${blendRecipeId}`, {
    product_type: 'TEST_QA', version_label: `BLEND_${Date.now()}`,
    size_target_s: 10.5, size_target_ss: 12, size_target_q: '', size_target_k_kk: 20,
    materials: [{ material_id: bpolId, amount: 80, unit: 'kg', role: 'Polyol' }, { material_id: bmdiId, amount: 40, unit: 'kg', role: 'MDI' }],
  });
  check('사이즈별 목표 총량: 유효값 저장 성공', br.status === 200, JSON.stringify(br.json));
  br = await api('GET', `/recipes/${blendRecipeId}`);
  check(
    '사이즈별 목표 총량: 등록값 반영 + 미등록(Q)은 null(0으로 계산하지 않음)',
    br.json?.size_target_s === 10.5 && br.json?.size_target_ss === 12 && br.json?.size_target_q === null && br.json?.size_target_k_kk === 20,
    JSON.stringify(br.json)
  );

  br = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA_BLENDLOG', worker: TEST_QA_WORKER, lot: 'TEST_QA_BLENDDL', materials: [{ material_id: bpolId, amount: 10 }] });
  const blendProdId = br.json.id;
  br = await api('POST', '/blend-downloads', {
    ref_type: 'production', ref_id: blendProdId, product_type: 'TEST_QA_BLENDLOG', base_name: 'TEST_QA_BLENDLOG_기준',
    sizes: { S: 1, SS: 2, Q: 3, KK: 4 }, results: [{ label: 'S', polKg: 7, mdiKg: 3 }],
  });
  check('블럭 배합 PNG 다운로드 기록: 생성 성공', br.status === 201, JSON.stringify(br.json));

  br = await api('GET', `/production/${blendProdId}`);
  check('블럭 배합 PNG 다운로드 기록: 생산기록 상세 조회에 포함됨', br.json?.blend_downloads?.length === 1, JSON.stringify(br.json?.blend_downloads));

  // 레시피 기준 다운로드도 같은 모음에 쌓이는지(날짜순/제품별 모아보기용)
  br = await api('POST', '/blend-downloads', {
    ref_type: 'recipe', ref_id: blendRecipeId, product_type: 'TEST_QA_BLENDLOG', base_name: 'TEST_QA_BLENDLOG_레시피기준',
    sizes: { S: 2, SS: 3, Q: 4, KK: 5 }, results: [{ label: 'S', polKg: 14, mdiKg: 6 }],
  });
  check('블럭 배합 PNG 다운로드 기록: 레시피 기준도 생성 성공', br.status === 201, JSON.stringify(br.json));

  br = await api('GET', '/blend-downloads?product_type=TEST_QA_BLENDLOG');
  check('블럭 배합 기록 모아보기: 제품으로 검색하면 레시피/시험발포 기준 모두 나옴(2건)', br.json?.length === 2, JSON.stringify(br.json));
  check('블럭 배합 기록 모아보기: 기본 정렬은 최신 날짜 먼저', br.json?.[0]?.ref_type === 'recipe', JSON.stringify(br.json?.map((x) => x.ref_type)));
  br = await api('GET', '/blend-downloads?product_type=TEST_QA_BLENDLOG&order=asc');
  check('블럭 배합 기록 모아보기: order=asc면 오래된 기록 먼저', br.json?.[0]?.ref_type === 'production', JSON.stringify(br.json?.map((x) => x.ref_type)));
  check('블럭 배합 기록 모아보기: 다른 제품으로 검색하면 0건', (await api('GET', '/blend-downloads?product_type=TEST_QA_없는제품')).json?.length === 0);

  await api('DELETE', `/production/${blendProdId}`);
  for (const row of (await api('GET', '/blend-downloads?product_type=TEST_QA_BLENDLOG')).json || []) {
    await api('DELETE', `/blend-downloads/${row.id}`);
  }
  await api('DELETE', `/recipes/${blendRecipeId}`);
  await api('DELETE', `/materials/${bpolId}`);
  await api('DELETE', `/materials/${bmdiId}`);
  await api('DELETE', `/materials/${baddId}`);

  // ---------- 배합판(블렌드 보드): 명시적 매핑/제안, 유효성, 동시수정 충돌 보호 ----------
  // 실제 10칸 중 하나('엘라스틱'/'여름')를 들여다보지만 절대 그 칸의 현재값을 바꾸지 않는다(실데이터 보호).
  const bbPolId = await findOrCreateMaterial('TEST_QA_BB_POL');
  const bbMdiId = await findOrCreateMaterial('TEST_QA_BB_MDI');
  let bb = await api('POST', '/recipes', {
    product_type: 'TEST_QA', version_label: `BB_${Date.now()}`,
    materials: [
      { material_id: bbPolId, amount: 70, unit: 'kg', role: 'Polyol' },
      { material_id: bbMdiId, amount: 30, unit: 'kg', role: 'MDI' },
    ],
  });
  check('배합판: 테스트용 레시피 생성 성공', bb.status === 201, JSON.stringify(bb.json));
  const bbRecipeId = bb.json.id;

  bb = await api('GET', '/blend-board');
  check('배합판: 전체 조회 성공(고정 10칸)', bb.status === 200 && bb.json?.slots?.length === 10, JSON.stringify(bb.json?.slots?.length));
  check('배합판: 제품·계절 목록이 고정 5×2', bb.json?.products?.length === 5 && bb.json?.seasons?.length === 2);

  bb = await api('GET', '/blend-board/history?product_key=없는제품&season=여름');
  check('배합판 이력: 목록에 없는 위치는 400', bb.status === 400, JSON.stringify(bb.json));

  bb = await api('POST', '/blend-downloads', {
    ref_type: 'recipe', ref_id: bbRecipeId, product_type: 'TEST_QA', base_name: 'TEST_QA_BB_계산',
    sizes: { S: 10 }, results: [{ label: 'S', polKg: 7, mdiKg: 3 }],
  });
  check('배합판: 확정 계산 생성 성공', bb.status === 201, JSON.stringify(bb.json));
  const bbCalcId = bb.json.id;

  bb = await api('GET', `/blend-board/suggest?calc_id=${bbCalcId}`);
  check('배합판 기본위치 제안: 매핑 등록 전에는 추정하지 않고 null', bb.json?.product_key === null && !!bb.json?.reason, JSON.stringify(bb.json));

  bb = await api('POST', '/settings/recipe-board-mapping', { recipe_id: bbRecipeId, product_key: '엘라스틱', season: '여름' });
  check('레시피→배합판 위치 매핑: 등록 성공', bb.status === 201, JSON.stringify(bb.json));
  const bbMappingId = bb.json.id;
  bb = await api('GET', `/blend-board/suggest?calc_id=${bbCalcId}`);
  check('배합판 기본위치 제안: 명시적 매핑대로 제안됨', bb.json?.product_key === '엘라스틱' && bb.json?.season === '여름', JSON.stringify(bb.json));

  bb = await api('POST', '/settings/recipe-board-mapping', { recipe_id: bbRecipeId, product_key: '레코텍', season: '겨울' });
  check('레시피→배합판 위치 매핑: 같은 레시피 재등록 시 위치를 덮어씀', bb.status === 200 || bb.status === 201, JSON.stringify(bb.json));
  bb = await api('GET', `/blend-board/suggest?calc_id=${bbCalcId}`);
  check('배합판 기본위치 제안: 덮어쓴 위치로 갱신됨', bb.json?.product_key === '레코텍' && bb.json?.season === '겨울', JSON.stringify(bb.json));

  bb = await api('POST', '/blend-board/register', { product_key: '없는제품', season: '여름', calc_id: bbCalcId });
  check('배합판 등록: 목록에 없는 위치는 400', bb.status === 400, JSON.stringify(bb.json));
  bb = await api('POST', '/blend-board/register', { product_key: '엘라스틱', season: '여름', calc_id: 999999999 });
  check('배합판 등록: 존재하지 않는 확정계산 ID는 400', bb.status === 400, JSON.stringify(bb.json));

  // 동시수정 충돌 보호 - 실제 '엘라스틱/여름' 칸의 지금 현재값을 읽어두고, 일부러 틀린 expected_current_id로만 검증한다(실제로 바꾸지 않음).
  const bbBefore = await api('GET', '/blend-board');
  const bbRealSlot = bbBefore.json.slots.find((s) => s.product_key === '엘라스틱' && s.season === '여름');
  const bbRealCurrentId = bbRealSlot?.registration?.id ?? null;
  const bbWrongExpected = bbRealCurrentId == null ? 999999999 : bbRealCurrentId + 999999;
  bb = await api('POST', '/blend-board/register', { product_key: '엘라스틱', season: '여름', calc_id: bbCalcId, expected_current_id: bbWrongExpected });
  check('배합판 등록: 예상 현재값이 실제와 다르면 409(동시수정 충돌)', bb.status === 409 && bb.json?.conflict === true, JSON.stringify(bb.json));
  check('배합판 등록: 409 응답의 error 필드에 사람이 읽을 안내문이 담김(클라이언트는 error만 노출함)', typeof bb.json?.error === 'string' && bb.json.error.length > 5, JSON.stringify(bb.json));
  const bbAfter = await api('GET', '/blend-board');
  const bbRealSlotAfter = bbAfter.json.slots.find((s) => s.product_key === '엘라스틱' && s.season === '여름');
  check(
    '배합판 등록: 충돌로 거부된 뒤에도 실제 엘라스틱/여름 칸 현재값은 그대로(실데이터 보호)',
    (bbRealSlotAfter?.registration?.id ?? null) === bbRealCurrentId,
    JSON.stringify({ before: bbRealCurrentId, after: bbRealSlotAfter?.registration?.id ?? null })
  );

  await api('DELETE', `/settings/recipe-board-mapping/${bbMappingId}`);
  bb = await api('GET', `/blend-board/suggest?calc_id=${bbCalcId}`);
  check('레시피→배합판 위치 매핑: 삭제 후에는 다시 제안 불가(null)', bb.json?.product_key === null, JSON.stringify(bb.json));

  await api('DELETE', `/blend-downloads/${bbCalcId}`);
  await api('DELETE', `/recipes/${bbRecipeId}`);
  await api('DELETE', `/materials/${bbPolId}`);
  await api('DELETE', `/materials/${bbMdiId}`);

  // ---------- 발포 사이즈·보정 설정(서버) ----------
  // 기본 배합(목표 총량)은 S·SS·Q·K/KK 공통이지만, 높이 보정은 K·KK 바닥 면적이 달라(176x215cm vs 190x215cm)
  // 치수·보정계수를 각각 따로 관리한다(통합 시도 때의 K_KK 한 행은 되돌렸다).
  const foamSizesBefore = await api('GET', '/settings/foam-sizes');
  check(
    '발포 사이즈 설정: S·SS·Q·K·KK 5개 사이즈를 각각 관리(K·KK는 높이 보정용으로 따로)',
    foamSizesBefore.json?.length === 5 && ['S', 'SS', 'Q', 'K', 'KK'].every((sz) => foamSizesBefore.json.some((s) => s.size === sz)),
    JSON.stringify(foamSizesBefore.json?.map((s) => s.size))
  );
  const kRow = foamSizesBefore.json.find((s) => s.size === 'K');
  const kkRow = foamSizesBefore.json.find((s) => s.size === 'KK');
  check(
    '발포 사이즈 설정: 과거 K(176x215)·KK(190x215) 치수가 임의 통합 없이 복원되어 서로 다름',
    kRow?.width_cm === 176 && kRow?.depth_cm === 215 && kkRow?.width_cm === 190 && kkRow?.depth_cm === 215,
    JSON.stringify({ K: kRow, KK: kkRow })
  );
  const sRow = foamSizesBefore.json.find((s) => s.size === 'S');
  check('발포 사이즈 설정: 가로·세로 0 이하는 거부(400, 기존값 보존)', (await api('PUT', '/settings/foam-sizes/S', { width_cm: 0, depth_cm: sRow.depth_cm })).status === 400);
  const sizePutBack = await api('PUT', '/settings/foam-sizes/S', { width_cm: sRow.width_cm, depth_cm: sRow.depth_cm });
  check('발포 사이즈 설정: 같은 값으로 저장(회귀검사가 실제 치수를 바꾸지 않음) 성공', sizePutBack.status === 200, JSON.stringify(sizePutBack.json));
  const foamSizesAfter = await api('GET', '/settings/foam-sizes');
  check('발포 사이즈 설정: 회귀검사 후에도 실제 치수는 그대로', JSON.stringify(foamSizesBefore.json) === JSON.stringify(foamSizesAfter.json));

  check('보정계수 설정: 계수 0 이하는 거부(400)', (await api('POST', '/settings/foam-correction', { product_type: 'TEST_QA_FOAM', size: 'S', factor: 0 })).status === 400);
  const corrAdd = await api('POST', '/settings/foam-correction', { product_type: 'TEST_QA_FOAM', size: 'S', factor: 1.1, measured_at: '2026-10-01', note: 'TEST_QA_NOTE' });
  check('보정계수 설정: 등록 성공', corrAdd.status === 201, JSON.stringify(corrAdd.json));
  const corrList = await api('GET', '/settings/foam-correction?product_type=TEST_QA_FOAM&size=S');
  check('보정계수 설정: 등록한 제품·사이즈로 조회됨', corrList.json?.length === 1 && corrList.json[0].factor === 1.1, JSON.stringify(corrList.json));
  const corrUpsert = await api('POST', '/settings/foam-correction', { product_type: 'TEST_QA_FOAM', size: 'S', factor: 1.2 });
  check('보정계수 설정: 같은 제품·사이즈로 다시 저장하면 새로 추가하지 않고 덮어씀(upsert)', corrUpsert.json?.id === corrAdd.json?.id, JSON.stringify(corrUpsert.json));
  const corrAfterUpsert = await api('GET', '/settings/foam-correction?product_type=TEST_QA_FOAM&size=S');
  check('보정계수 설정: upsert 후 값이 갱신되고 행이 늘지 않음', corrAfterUpsert.json?.length === 1 && corrAfterUpsert.json[0].factor === 1.2, JSON.stringify(corrAfterUpsert.json));
  await api('DELETE', `/settings/foam-correction/${corrAdd.json.id}`);
  const corrAfterDelete = await api('GET', '/settings/foam-correction?product_type=TEST_QA_FOAM&size=S');
  check('보정계수 설정: 삭제 후 조회되지 않음(미등록 상태=이론 추정값 1로 복귀)', corrAfterDelete.json?.length === 0);

  // ---------- 제품별 품질 승인 규격 설정(서버) ----------
  check('품질 승인규격: 최소·최대 둘 다 비우면 거부(400)', (await api('POST', '/settings/quality-specs', { product_type: 'TEST_QA_SPEC', item_key: 'density' })).status === 400);
  const specAdd = await api('POST', '/settings/quality-specs', { product_type: 'TEST_QA_SPEC', item_key: 'density', min_value: 10, max_value: 20 });
  check('품질 승인규격: 등록 성공', specAdd.status === 201, JSON.stringify(specAdd.json));
  const specList = await api('GET', '/settings/quality-specs?product_type=TEST_QA_SPEC&item_key=density');
  check('품질 승인규격: 등록한 제품·항목으로 조회됨', specList.json?.length === 1 && specList.json[0].min_value === 10 && specList.json[0].max_value === 20, JSON.stringify(specList.json));
  const specUpsert = await api('POST', '/settings/quality-specs', { product_type: 'TEST_QA_SPEC', item_key: 'density', min_value: 12, max_value: 22 });
  check('품질 승인규격: 같은 제품·항목으로 다시 저장하면 덮어씀(upsert)', specUpsert.json?.id === specAdd.json?.id, JSON.stringify(specUpsert.json));
  const specAfterUpsert = await api('GET', '/settings/quality-specs?product_type=TEST_QA_SPEC&item_key=density');
  check('품질 승인규격: upsert 후 값 갱신, 행 안 늘어남', specAfterUpsert.json?.length === 1 && specAfterUpsert.json[0].min_value === 12, JSON.stringify(specAfterUpsert.json));
  await api('DELETE', `/settings/quality-specs/${specAdd.json.id}`);
  const specAfterDelete = await api('GET', '/settings/quality-specs?product_type=TEST_QA_SPEC&item_key=density');
  check('품질 승인규격: 삭제 후 조회되지 않음(미등록=자동 합격 금지 상태로 복귀)', specAfterDelete.json?.length === 0);

  // ---------- 기존 g 데이터 변환 확인(읽기 전용) - 사용자가 보존을 요청한 TEST_QA_20261008 실데이터 ----------
  const legacyRecipes = (await api('GET', '/recipes?include_inactive=1&q=TEST_QA_20261008')).json || [];
  if (legacyRecipes.length > 0) {
    const legacyDetail = await api('GET', `/recipes/${legacyRecipes[0].id}`);
    const legacyRow = legacyDetail.json?.materials?.find((m) => m.amount === 0.5 && m.unit === 'kg');
    check('기존 g 데이터 변환: TEST_QA_20261008 레시피의 500g이 0.5kg로 변환되어 보존됨', !!legacyRow, JSON.stringify(legacyDetail.json?.materials));
  } else {
    check('기존 g 데이터 변환: TEST_QA_20261008 레시피 확인(없으면 건너뜀)', true, '해당 레시피를 찾지 못해 건너뜀');
  }

  // ---------- 액비 표시 통일: POL 100 : MDI x (x = MDI/POL*100) ----------
  check('액비 표시: POL 1kg·MDI 0.5kg -> POL 100 : MDI 50', computeLiquidRatioDisplay(1, 0.5) === 'POL 100 : MDI 50', computeLiquidRatioDisplay(1, 0.5));
  check('액비 표시: POL이 0이면 계산 불가(이유 포함)', computeLiquidRatioDisplay(0, 5).includes('계산 불가'));
  check('액비 표시: 값이 없으면 계산 불가(이유 포함)', computeLiquidRatioDisplay(null, 5).includes('계산 불가'));

  // ---------- 기준 대비 변경값 강조(baselineDiff 순수함수) ----------
  check('변경강조: baseline 없으면 hasBaseline=false(추측 안 함)', hasBaseline(null) === false && hasBaseline({ materials: [] }) === true);
  check('변경강조: 질량 단위가 달라도(g/kg) 같은 값이면 변경 아님', amountChanged(1000, 'g', 1, 'kg') === false);
  check('변경강조: 0.0001kg 미만 반올림 차이는 변경 아님', amountChanged(1.00001, 'kg', 1, 'kg') === false);
  check('변경강조: 실제로 값이 다르면 변경', amountChanged(1.1, 'kg', 1, 'kg') === true);

  const diffBase = [
    { material_id: 1, name: 'A', amount: 1, unit: 'kg', role: 'Polyol' },
    { material_id: 2, name: 'B', amount: 2, unit: 'kg', role: 'MDI' },
  ];
  const diffCurrentChanged = [
    { material_id: 1, name: 'A', amount: 1.5, unit: 'kg', role: 'Polyol' }, // 변경
    { material_id: 3, name: 'C', amount: 1, unit: 'kg', role: '' }, // 추가(B는 삭제됨)
  ];
  const matDiff = diffMaterials(diffBase, diffCurrentChanged);
  check('변경강조: 투입량이 바뀐 원료를 changedKeys에 담음', matDiff.changedKeys.has('id:1'), JSON.stringify([...matDiff.changedKeys]));
  check('변경강조: 새로 추가된 원료를 addedKeys에 담음', matDiff.addedKeys.has('id:3'));
  check('변경강조: 기준에 있던 원료가 빠지면 removed에 담음(별도 변경 내역)', matDiff.removed.some((m) => m.name === 'B'));
  const matDiffSame = diffMaterials(diffBase, diffBase);
  check('변경강조: 기준으로 되돌리면(같은 값) 강조 해제', matDiffSame.changedKeys.size === 0 && matDiffSame.added.length === 0 && matDiffSame.removed.length === 0);

  const varDiff = diffVariables({ room_temp_c: 20 }, { room_temp_c: 25 });
  check('변경강조: 생산조건 값이 바뀌면 changed에 담음', varDiff.has('room_temp_c'));
  check('변경강조: 생산조건 값이 같으면 변경 없음', diffVariables({ room_temp_c: 20 }, { room_temp_c: 20 }).size === 0);
  check('변경강조: 기준값이 원래 미입력이었으면 새로 입력해도 변경으로 표시 안 함', diffVariables({}, { room_temp_c: 25 }).size === 0);
  check('변경강조: 기준값은 있었는데 지금 비어있으면 변경(값 제거)', diffVariables({ room_temp_c: 20 }, { room_temp_c: '' }).has('room_temp_c'));

  check('변경강조: 하위 구성 투입량이 바뀌면 변경으로 판정', subComponentsChanged(
    [{ component_material_id: 10, amount: 70, unit: 'g' }],
    [{ component_material_id: 10, amount: 0.08, unit: 'kg' }]
  ));
  check('변경강조: 하위 구성이 기준과 같으면(단위만 다름) 변경 아님', !subComponentsChanged(
    [{ component_material_id: 10, amount: 70, unit: 'g' }],
    [{ component_material_id: 10, amount: 0.07, unit: 'kg' }]
  ));

  // 예: H2O 17kg -> 16kg으로 바뀌면 H2O'만' 강조(다른 항목은 그대로 유지)
  const compBase = [{ component_material_id: 1, component_name: 'A', amount: 70, unit: 'kg' }, { component_material_id: 2, component_name: 'H2O', amount: 17, unit: 'kg' }];
  const compCur = [{ component_material_id: 1, component_name: 'A', amount: 70, unit: 'kg' }, { component_material_id: 2, component_name: 'H2O', amount: 16, unit: 'kg' }];
  const compChangedSet = changedComponentKeys(compBase, compCur);
  check('변경강조: 하위 구성 중 바뀐 항목(H2O)만 강조 대상으로 식별', compChangedSet.has('2') && !compChangedSet.has('1'), JSON.stringify([...compChangedSet]));
  check('변경강조: 기준에 없던(새로 추가된) 하위 항목도 강조 대상', changedComponentKeys([], compCur).size === 2);
  check('변경강조: 동일하면 강조 대상 없음', changedComponentKeys(compBase, compBase).size === 0);

  // ---------- 기준 대비 변경값 강조: '생산기록에서 레시피를 불러온 뒤 하위 항목 수정' 실제 흐름을 API로 재현 ----------
  // 작성 화면(Production.jsx)의 captureBaseline과 같은 우선순위(이 기록 수정값 > 레시피 수정값 > 원료 기준값)로
  // 실제 서버 응답 형태를 그대로 사용해 subComponentsChanged가 올바르게 판정하는지 끝까지 확인한다.
  const bomParentId2 = await findOrCreateMaterial('TEST_QA_BOMDIFF_PARENT');
  const bomC1Id = await findOrCreateMaterial('TEST_QA_BOMDIFF_C1');
  const bomC2Id = await findOrCreateMaterial('TEST_QA_BOMDIFF_C2');
  await api('PUT', `/materials/${bomParentId2}/components`, { components: [{ material_id: bomC1Id, amount: 0.07, unit: 'kg' }, { material_id: bomC2Id, amount: 0.03, unit: 'kg' }] });

  // 1) 레시피에 recipe-level 하위 수정값 없이 등록 -> baseline은 원료 기준값(70/30)을 따라야 한다.
  let bd = await api('POST', '/recipes', { product_type: 'TEST_QA', version_label: `BOMDIFF_${Date.now()}`, materials: [{ material_id: bomParentId2, amount: 1, unit: 'kg' }] });
  const bomRecipeId = bd.json.id;
  bd = await api('GET', `/recipes/${bomRecipeId}`);
  check('변경강조(흐름 재현): 레시피에 수정값이 없으면 recipe.sub_overrides가 비어있음', (bd.json.sub_overrides || []).length === 0);
  const bomMaterialDetail = (await api('GET', `/materials/${bomParentId2}`)).json;
  const bomBaselineFromRecipeLoad = bomMaterialDetail.components; // captureBaseline이 원료 기준값으로 떨어지는 경로

  // 2) 생산기록에 이 레시피 구성을 불러와 등록(구성 불러오기와 동일) 후, 하위 항목을 수정(70/30 -> 80/0, C2 제거)해 저장.
  bd = await api('POST', '/production', {
    production_date: '2026-10-08', product_type: 'TEST_QA_BOMDIFF', worker: TEST_QA_WORKER, lot: 'TEST_QA_BOMDIFF_1', recipe_id: bomRecipeId,
    materials: [{ material_id: bomParentId2, amount: 1, unit: 'kg' }],
    sub_overrides: [{ material_id: bomParentId2, components: [{ material_id: bomC1Id, amount: 0.08, unit: 'kg' }] }],
  });
  check('변경강조(흐름 재현): 하위 항목을 바꾼 생산기록 생성 성공', bd.status === 201, JSON.stringify(bd.json));
  const bomProdId = bd.json.id;
  bd = await api('GET', `/production/${bomProdId}`);
  const bomEffectiveAfterEdit = (bd.json.sub_overrides || []).find((o) => o.material_id === bomParentId2)?.components;
  check(
    '변경강조(흐름 재현): 실제 서버 응답으로 비교해도 하위 항목 수정이 변경으로 판정됨',
    subComponentsChanged(bomBaselineFromRecipeLoad, bomEffectiveAfterEdit),
    JSON.stringify({ baseline: bomBaselineFromRecipeLoad, effective: bomEffectiveAfterEdit })
  );

  // 3) 대조: 수정 없이 그대로 저장한 생산기록은 변경으로 판정되지 않아야 한다(원료 기준값과 동일).
  bd = await api('POST', '/production', {
    production_date: '2026-10-08', product_type: 'TEST_QA_BOMDIFF', worker: TEST_QA_WORKER, lot: 'TEST_QA_BOMDIFF_2', recipe_id: bomRecipeId,
    materials: [{ material_id: bomParentId2, amount: 1, unit: 'kg' }],
  });
  const bomProdId2 = bd.json.id;
  bd = await api('GET', `/production/${bomProdId2}`);
  const bomEffectiveUnchanged = (bd.json.sub_overrides || []).find((o) => o.material_id === bomParentId2)?.components; // 수정 안 했으면 undefined(기준값 그대로 사용)
  check(
    '변경강조(흐름 재현): 하위 항목을 안 바꾼 생산기록은 변경 아님으로 판정',
    !subComponentsChanged(bomBaselineFromRecipeLoad, bomEffectiveUnchanged || bomBaselineFromRecipeLoad)
  );

  await api('DELETE', `/production/${bomProdId}`);
  await api('DELETE', `/production/${bomProdId2}`);
  await api('DELETE', `/recipes/${bomRecipeId}`);
  await api('PUT', `/materials/${bomParentId2}/components`, { components: [] });
  await api('DELETE', `/materials/${bomParentId2}`);
  await api('DELETE', `/materials/${bomC1Id}`);
  await api('DELETE', `/materials/${bomC2Id}`);

  // ---------- 기준 대비 변경값 강조: 서버에 비교 기준(baseline_snapshot) 저장/보존 ----------
  const diffPolId = await findOrCreateMaterial('TEST_QA_DIFF_POL');
  const diffMdiId = await findOrCreateMaterial('TEST_QA_DIFF_MDI');
  const baselineSnapshot = {
    materials: [
      { material_id: diffPolId, name: 'TEST_QA_DIFF_POL', amount: 1, unit: 'kg', role: 'Polyol' },
      { material_id: diffMdiId, name: 'TEST_QA_DIFF_MDI', amount: 0.5, unit: 'kg', role: 'MDI' },
    ],
    subComponents: {},
    variables: { room_temp_c: 20 },
  };
  let dr = await api('POST', '/production', {
    production_date: '2026-10-08', product_type: 'TEST_QA_DIFF', worker: TEST_QA_WORKER, lot: 'TEST_QA_DIFF_1',
    materials: [{ material_id: diffPolId, amount: 1.2, role: 'Polyol' }, { material_id: diffMdiId, amount: 0.5, role: 'MDI' }],
    variables: { room_temp_c: 25 },
    baseline_snapshot: baselineSnapshot,
  });
  check('변경강조(서버): baseline_snapshot과 함께 생성 성공', dr.status === 201, JSON.stringify(dr.json));
  const diffProdId = dr.json.id;
  dr = await api('GET', `/production/${diffProdId}`);
  check('변경강조(서버): 조회 시 baseline_snapshot이 그대로 돌아옴', JSON.stringify(dr.json?.baseline_snapshot) === JSON.stringify(baselineSnapshot), JSON.stringify(dr.json?.baseline_snapshot));

  // baseline_snapshot 없이 PUT하면(구버전 클라이언트 등) 기존 비교 기준을 그대로 보존
  dr = await api('PUT', `/production/${diffProdId}`, {
    production_date: '2026-10-08', product_type: 'TEST_QA_DIFF', worker: TEST_QA_WORKER, lot: 'TEST_QA_DIFF_1',
    materials: [{ material_id: diffPolId, amount: 1.3, role: 'Polyol' }, { material_id: diffMdiId, amount: 0.5, role: 'MDI' }],
    variables: { room_temp_c: 25 },
  });
  check('변경강조(서버): baseline_snapshot 생략한 수정 성공', dr.status === 200, JSON.stringify(dr.json));
  dr = await api('GET', `/production/${diffProdId}`);
  check('변경강조(서버): baseline_snapshot을 안 보내면 기존 비교 기준 보존(추측해서 지우지 않음)', JSON.stringify(dr.json?.baseline_snapshot) === JSON.stringify(baselineSnapshot));

  // 원본 레시피/원료가 나중에 바뀌어도 이 기록의 비교 기준은 그대로(이미 캡처된 스냅샷을 쓰므로 당연히 불변) -
  // 원료 이름을 바꿔도 저장된 baseline_snapshot 문자열 자체는 영향받지 않음을 확인.
  await api('PUT', `/materials/${diffPolId}`, { name: 'TEST_QA_DIFF_POL_RENAMED', unit: 'kg' });
  dr = await api('GET', `/production/${diffProdId}`);
  check(
    '변경강조(서버): 원료명이 바뀌어도 보존된 비교 기준의 원료명은 그대로',
    dr.json?.baseline_snapshot?.materials?.[0]?.name === 'TEST_QA_DIFF_POL',
    JSON.stringify(dr.json?.baseline_snapshot)
  );
  await api('PUT', `/materials/${diffPolId}`, { name: 'TEST_QA_DIFF_POL', unit: 'kg' }); // 원상 복구

  // baseline_snapshot: null을 명시적으로 보내면(비교 기준 제거) 실제로 비워진다.
  dr = await api('PUT', `/production/${diffProdId}`, {
    production_date: '2026-10-08', product_type: 'TEST_QA_DIFF', worker: TEST_QA_WORKER, lot: 'TEST_QA_DIFF_1',
    materials: [{ material_id: diffPolId, amount: 1.3, role: 'Polyol' }],
    variables: {}, baseline_snapshot: null,
  });
  dr = await api('GET', `/production/${diffProdId}`);
  check('변경강조(서버): baseline_snapshot:null을 명시하면 실제로 비워짐', dr.json?.baseline_snapshot === null, JSON.stringify(dr.json?.baseline_snapshot));

  await api('DELETE', `/production/${diffProdId}`);
  await api('DELETE', `/materials/${diffPolId}`);
  await api('DELETE', `/materials/${diffMdiId}`);

  // ---------- 품질검사 초기 목록: 생산기록 조회에 검사 상태(미검사/미판정/합격/불합격) 포함 + 등록일(created) 정렬 ----------
  const qsMat = await findOrCreateMaterial('TEST_QA_QLIST');
  let qr = await api('POST', '/production', { production_date: '2026-10-01', product_type: 'TEST_QA_QLIST', worker: TEST_QA_WORKER, lot: 'TEST_QA_QLIST_1', materials: [{ material_id: qsMat, amount: 1 }] });
  const qlistProdId = qr.json.id;
  qr = await api('GET', '/production?limit=500');
  const qlistRow0 = qr.json.find((r) => r.id === qlistProdId);
  check('품질검사 초기 목록: 검사 결과가 없으면 quality_result_count=0(미검사로 판정 가능)', qlistRow0?.quality_result_count === 0, JSON.stringify(qlistRow0));

  const qItems = await api('GET', '/quality/items');
  const passFailItem = qItems.json.find((i) => i.key === 'pass_fail');
  if (passFailItem) {
    await api('PUT', `/quality/${qlistProdId}`, { inspected_at: '2026-10-01', results: { pass_fail: '합격' } });
    qr = await api('GET', '/production?limit=500');
    const qlistRow1 = qr.json.find((r) => r.id === qlistProdId);
    check('품질검사 초기 목록: 합격 판정이 quality_pass_fail에 반영됨', qlistRow1?.quality_result_count > 0 && qlistRow1?.quality_pass_fail === '합격', JSON.stringify(qlistRow1));

    // 검사 대기 목록(status=pending) - 합불 판정이 끝난 기록은 빠지고, 발포일이 오래돼도 아직 미판정(진행중)이면
    // 숨기지 않고 포함돼야 한다(등록일 기준으로만 거르며, 안내 수정을 이유로 오래된 대기건을 숨기지 않음).
    let pendingCheck = await api('GET', '/production?status=pending&product_type=TEST_QA_QLIST&limit=500');
    check('검사 대기(status=pending): 합격 처리된 기록은 제외됨', !pendingCheck.json.some((r) => r.id === qlistProdId), JSON.stringify(pendingCheck.json.map((r) => r.id)));

    const qlistPending = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA_QLIST', worker: TEST_QA_WORKER, lot: 'TEST_QA_QLIST_PENDING', materials: [{ material_id: qsMat, amount: 1 }] });
    const qlistPendingId = qlistPending.json.id;
    await api('PUT', `/quality/${qlistPendingId}`, { inspected_at: '2026-09-01', results: { density: 55 } }); // pass_fail 없이 값만 입력 = 진행중(검사 대기)
    pendingCheck = await api('GET', '/production?status=pending&product_type=TEST_QA_QLIST&limit=500');
    check(
      '검사 대기(status=pending): 발포일이 오래돼도(2026-09-01) 미판정이면 포함됨(등록일 기준으로만 거름)',
      pendingCheck.json.some((r) => r.id === qlistPendingId),
      JSON.stringify(pendingCheck.json.map((r) => r.id))
    );
    await api('PUT', `/quality/${qlistPendingId}`, { inspected_at: null, inspector: null, note: null, results: {} });
    await api('DELETE', `/production/${qlistPendingId}`);
  } else {
    check('품질검사 초기 목록: pass_fail 항목 없음(건너뜀)', true, 'quality_items에 pass_fail 키가 없어 건너뜀');
  }

  qr = await api('GET', '/production?order=created&limit=500');
  const createdOrderIds = qr.json.map((r) => r.id);
  const sortedCheck = [...createdOrderIds].every((id, i) => i === 0 || qr.json[i - 1].created_at >= qr.json[i].created_at);
  check('품질검사 초기 목록: order=created는 등록일(created_at) 내림차순', sortedCheck);

  await api('PUT', `/quality/${qlistProdId}`, { inspected_at: null, inspector: null, note: null, results: {} }); // 품질검사 결과가 있으면 삭제가 막히므로 먼저 비운다
  await api('DELETE', `/production/${qlistProdId}`);
  await api('DELETE', `/materials/${qsMat}`);

  // ---------- 발포기록 비교(recordCompare 순수함수) ----------
  check('비교: 단위가 달라도(g/kg) 같은 값이면 동일', compareAmount(1000, 'g', 1, 'kg').kind === 'same');
  check('비교: 빈칸과 0은 구분(한쪽만 0이면 그쪽에만 있음으로 보지 않고 값 비교)', compareAmount(0, 'kg', '', 'kg').kind === 'a_only');
  check('비교: 둘 다 빈칸이면 동일', compareAmount('', 'kg', '', 'kg').kind === 'same');
  check('비교: 둘 다 0이면 동일', compareAmount(0, 'kg', 0, 'kg').kind === 'same');
  const up = compareAmount(1, 'kg', 1.5, 'kg');
  check('비교: B가 크면 up(증가), 차이 0.5kg', up.kind === 'up' && Math.abs(up.diff - 0.5) < 1e-9, JSON.stringify(up));
  const down = compareAmount(1.5, 'kg', 1, 'kg');
  check('비교: B가 작으면 down(감소), 차이 -0.5kg', down.kind === 'down' && Math.abs(down.diff + 0.5) < 1e-9, JSON.stringify(down));
  check('비교: 질량과 부피처럼 환산 불가 단위는 비교 불가(이유 포함)', compareAmount(1, 'kg', 1, 'L').kind === 'incomparable');
  check('비교: 0.0001kg 미만 차이는 동일(기존 정밀도 기준)', compareAmount(1, 'kg', 1.00001, 'kg').kind === 'same');

  check('비교 표시: 증가는 ▲ 증가 + 값(붉은색 계열 클래스)', formatDiff(up).text === '▲ 증가 +0.5 kg' && formatDiff(up).cls === 'diff-up');
  check('비교 표시: 감소는 ▼ 감소 - 값(파란색 계열 클래스)', formatDiff(down).text === '▼ 감소 -0.5 kg' && formatDiff(down).cls === 'diff-down');
  check('비교 표시: 동일은 회색 "동일"', formatDiff({ kind: 'same' }).text === '동일' && formatDiff({ kind: 'same' }).cls === 'diff-same');
  check('비교 표시: 한쪽에만 있으면 "A에만 있음"/"B에만 있음"', formatDiff({ kind: 'a_only' }).text === 'A에만 있음' && formatDiff({ kind: 'b_only' }).text === 'B에만 있음');
  check(
    '비교 표시: A/B에만 있음은 서로 다른 테마 색상 클래스로 구분(식별 편의)',
    formatDiff({ kind: 'a_only' }).cls === 'diff-a-only' && formatDiff({ kind: 'b_only' }).cls === 'diff-b-only' && formatDiff({ kind: 'a_only' }).cls !== formatDiff({ kind: 'b_only' }).cls
  );

  check('비교: 텍스트 동일/다름/한쪽만', compareText('x', 'x').kind === 'same' && compareText('x', 'y').kind === 'diff' && compareText('', 'y').kind === 'b_only');
  check('비교: 숫자형 값은 수치로, 아니면 텍스트로 비교', compareValue('1', '2').kind === 'up' && compareValue('합격', '불합격').kind === 'diff');
  const numDown = compareNumber(50, 42.857, 2);
  check('비교: 액비처럼 단위 없는 숫자도 증감 비교', numDown.kind === 'down' && Math.abs(numDown.diff + 7.14) < 0.01, JSON.stringify(numDown));
  check('비교: 액비 값 계산(POL1kg·MDI0.5kg -> 50)', computeLiquidRatioValue(1, 0.5) === 50);

  check(
    '비교: 원료 목록 합집합 - A 순서를 우선하고 B에만 있는 항목은 뒤에 붙임(누락 방지)',
    JSON.stringify(unionByKey([{ material_id: 1 }, { material_id: 2 }], [{ material_id: 2 }, { material_id: 3 }], materialKey).map((x) => x.key))
      === JSON.stringify(['id:1', 'id:2', 'id:3'])
  );
  check('비교: 원료 총 중량은 질량 단위만 kg로 합산', totalMassKg([{ amount: 1, unit: 'kg' }, { amount: 500, unit: 'g' }, { amount: 3, unit: '개' }]) === 1.5);
  check('비교: 질량 원료가 하나도 없으면 null', totalMassKg([{ amount: 3, unit: '개' }]) === null);
  check('비교: materialKey는 material_id 우선, 없으면 이름으로', materialKey({ material_id: 5 }) === 'id:5' && materialKey({ name: 'X' }) === 'name:x');
  check('비교: componentKey는 component_material_id 기준', componentKey({ component_material_id: 7 }) === 'id:7');
  check('비교: componentKey - id가 없으면 이름으로(하위항목 중 같은 원료는 같은 행으로 취급)', componentKey({ component_name: 'H2O' }) === 'name:h2o');
  check(
    '비교: 하위 항목 중 같은 원료는(id 기준) A·B 양쪽에 있어도 한 행으로 합쳐짐',
    unionByKey([{ component_material_id: 1, component_name: 'H2O', amount: 1 }], [{ component_material_id: 1, component_name: 'H2O', amount: 2 }], componentKey).length === 1
  );
  check(
    '비교: id가 없는 하위 항목도 이름이 같으면 한 행으로 합쳐짐(id 누락 대비 안전망)',
    unionByKey([{ component_name: 'H2O', amount: 1 }], [{ component_name: 'H2O', amount: 2 }], componentKey).length === 1
  );

  // 실제 보고된 사례: 제품마다 폴리올 원료명이 다름(예: 레코텍_폴리올 vs 레코텍(5613MP)_폴리올) - 역할이
  // 같고 각 기록에 하나씩이면 이름·식별자가 달라도 같은 배합군으로 짝지어 하위 구성까지 비교해야 한다.
  const roleA = [
    { material_id: 101, material_name: 'TEST_QA_레코텍_폴리올', role: 'Polyol', amount: 70 },
    { material_id: 201, material_name: 'TEST_QA_MDI_공통', role: 'MDI', amount: 30 },
  ];
  const roleB = [
    { material_id: 102, material_name: 'TEST_QA_레코텍(5613MP)_폴리올', role: 'Polyol', amount: 72 },
    { material_id: 201, material_name: 'TEST_QA_MDI_공통', role: 'MDI', amount: 30 },
  ];
  const paired = pairMaterialsByRole(roleA, roleB, POLYOL_ROLES, MDI_ROLES);
  check('비교: 이름이 다른 폴리올도 양쪽에 1개씩이면 같은 배합군(행)으로 짝지어짐', paired.length === 2, JSON.stringify(paired.map((p) => p.key)));
  const polPair = paired.find((p) => p.roleLabel === '폴리올');
  check(
    '비교: 짝지어진 폴리올 행은 서로 다른 원료를 A/B 각각 그대로 들고 있음(하위 구성도 각자 기준으로 비교 가능)',
    polPair?.a?.material_id === 101 && polPair?.b?.material_id === 102,
    JSON.stringify(polPair)
  );
  check('비교: MDI처럼 이름·식별자가 같으면 평소처럼 식별자로 매칭', paired.find((p) => p.key === 'id:201') !== undefined);
  check('비교: 원료 행 순서는 폴리올이 먼저, MDI가 그 다음', paired[0].roleLabel === '폴리올' && paired[1].key === 'id:201');

  // 같은 역할 원료가 한쪽에 2개 이상이면(모호함) 추측하지 않고 식별자 기준으로만 매칭한다.
  const ambiguousA = [{ material_id: 1, role: 'Polyol', amount: 10 }, { material_id: 2, role: 'Polyol', amount: 5 }];
  const ambiguousB = [{ material_id: 1, role: 'Polyol', amount: 11 }];
  const ambiguousPaired = pairMaterialsByRole(ambiguousA, ambiguousB, POLYOL_ROLES, MDI_ROLES);
  check(
    '비교: 같은 역할 원료가 여러 개라 모호하면 역할로 추측하지 않고 식별자로만 매칭',
    ambiguousPaired.length === 2 && !ambiguousPaired.some((p) => p.roleLabel),
    JSON.stringify(ambiguousPaired)
  );

  // 하위 구성 출처(effectiveSubComponents): 이 기록 수정값 > 레시피 수정값 > 원료 기준값 순 + 출처 표시
  const mockRecordOwn = { production: { sub_overrides: [{ material_id: 1, components: [{ component_material_id: 10, amount: 1 }] }] }, recipe: null, materialBomCache: {} };
  check('비교: 하위 구성 - 기록 자체 수정값이 있으면 그걸 쓰고 출처는 record', effectiveSubComponents(mockRecordOwn, 1).source === 'record');
  const mockRecordRecipe = { production: { sub_overrides: [] }, recipe: { sub_overrides: [{ material_id: 1, components: [{ component_material_id: 10, amount: 2 }] }] }, materialBomCache: {} };
  check('비교: 하위 구성 - 기록 수정값 없으면 레시피 수정값, 출처는 recipe', effectiveSubComponents(mockRecordRecipe, 1).source === 'recipe');
  const mockRecordBaseline = { production: { sub_overrides: [] }, recipe: null, materialBomCache: { 1: [{ component_material_id: 10, amount: 3 }] } };
  check('비교: 둘 다 없으면 원료 기준값, 출처는 material_baseline(화면에 참고 표시 필요)', effectiveSubComponents(mockRecordBaseline, 1).source === 'material_baseline');

  // ---------- 발포기록 비교: 실제 API 응답으로 B-A 방향 재현 ----------
  const cmpMat = await findOrCreateMaterial('TEST_QA_COMPARE_MAT');
  let ca = await api('POST', '/production', { production_date: '2026-10-01', product_type: 'TEST_QA_COMPARE', worker: TEST_QA_WORKER, lot: 'TEST_QA_COMPARE_A', materials: [{ material_id: cmpMat, amount: 1, unit: 'kg' }], variables: { room_temp_c: 20 } });
  const cmpAId = ca.json.id;
  let cb = await api('POST', '/production', { production_date: '2026-10-02', product_type: 'TEST_QA_COMPARE', worker: TEST_QA_WORKER, lot: 'TEST_QA_COMPARE_B', materials: [{ material_id: cmpMat, amount: 1.4, unit: 'kg' }], variables: { room_temp_c: 23 } });
  const cmpBId = cb.json.id;
  const recA = (await api('GET', `/production/${cmpAId}`)).json;
  const recB = (await api('GET', `/production/${cmpBId}`)).json;
  const matched = unionByKey(recA.materials, recB.materials, materialKey);
  check('비교(실제 API): A/B 생산기록의 같은 원료가 한 행으로 매칭됨', matched.length === 1 && !!matched[0].a && !!matched[0].b, JSON.stringify(matched.map((m) => m.key)));
  const cmpResult = compareAmount(matched[0].a.amount, matched[0].a.unit, matched[0].b.amount, matched[0].b.unit);
  check('비교(실제 API): B(1.4kg)가 A(1kg)보다 많으면 증가(+0.4kg)로 판정', cmpResult.kind === 'up' && Math.abs(cmpResult.diff - 0.4) < 1e-9, JSON.stringify(cmpResult));
  const varA = Object.fromEntries(recA.variables.map((v) => [v.variable_key, v.value_number ?? v.value_text]));
  const varB = Object.fromEntries(recB.variables.map((v) => [v.variable_key, v.value_number ?? v.value_text]));
  check('비교(실제 API): 생산조건 room_temp_c 증가(20->23) 판정', compareValue(varA.room_temp_c, varB.room_temp_c).kind === 'up');
  await api('DELETE', `/production/${cmpAId}`);
  await api('DELETE', `/production/${cmpBId}`);
  await api('DELETE', `/materials/${cmpMat}`);

  // ---------- 검색: 기록 자체에 원료가 없어도 연결된 레시피의 역할로 Polyol/MDI/액비를 '참고값'으로 보충 ----------
  // (DEMO 기록이 원료를 기록하지 않았는데도 '비교 변수 없음'으로만 나오던 문제의 재현·수정 확인)
  const srPol = await findOrCreateMaterial('TEST_QA_SEARCHFALLBACK_POL');
  const srMdi = await findOrCreateMaterial('TEST_QA_SEARCHFALLBACK_MDI');
  const srRecipe = await api('POST', '/recipes', {
    product_type: 'TEST_QA_SEARCHFALLBACK', version_label: `SRFB_${Date.now()}`,
    materials: [
      { material_id: srPol, amount: 70, unit: 'kg', role: 'Polyol' },
      { material_id: srMdi, amount: 30, unit: 'kg', role: 'MDI' },
    ],
  });
  const srRecipeId = srRecipe.json.id;
  // 필수값 규칙(1행 이상의 투입량) 때문에 완전히 빈 materials는 더 이상 저장되지 않으므로, Polyol/MDI
  // 역할이 없는 필러 원료 1행만 넣는다(폴리올/MDI 역할 합계는 여전히 0이라 레시피 참고값 보충 로직은 그대로 재현됨).
  const srFiller = [{ material_name: 'TEST_QA_SEARCHFALLBACK_FILLER', amount: 1, unit: 'kg' }];
  const srProd = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA_SEARCHFALLBACK', worker: TEST_QA_WORKER, recipe_id: srRecipeId,
    lot: 'TEST_QA_SEARCHFALLBACK_1', materials: srFiller,
  });
  const srProdId = srProd.json.id;
  const srSearch = await api('POST', '/search/similarity', { conditions: { polyol_kg: 70 }, filters: { product_type: 'TEST_QA_SEARCHFALLBACK' }, limit: 20 });
  const srResult = srSearch.json?.results?.find((r) => r.id === srProdId);
  check(
    '검색: 기록 자체엔 원료가 없어도 연결된 레시피 역할로 Polyol 값을 참고값으로 보충해 비교됨(현재 레시피 기준으로 표시)',
    srResult?.matched_count === 1 && srResult.basis === 'recipe_reference' && srResult.estimated?.some((e) => e.key === 'polyol_kg' && e.source === 'recipe_current'),
    JSON.stringify(srResult)
  );
  // 당시 레시피 스냅샷(baseline_snapshot)이 있으면 지금의 레시피보다 그 스냅샷을 우선 사용한다.
  const srProdSnap = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA_SEARCHFALLBACK', worker: TEST_QA_WORKER, recipe_id: srRecipeId,
    lot: 'TEST_QA_SEARCHFALLBACK_3', materials: srFiller,
    baseline_snapshot: {
      materials: [
        { material_id: srPol, name: 'TEST_QA_SEARCHFALLBACK_POL', amount: 100, unit: 'kg', role: 'Polyol' },
        { material_id: srMdi, name: 'TEST_QA_SEARCHFALLBACK_MDI', amount: 50, unit: 'kg', role: 'MDI' },
      ],
      subComponents: {}, variables: {},
    },
  });
  const srSearch3 = await api('POST', '/search/similarity', { conditions: { polyol_kg: 100 }, filters: { product_type: 'TEST_QA_SEARCHFALLBACK' }, limit: 20 });
  const srResult3 = srSearch3.json?.results?.find((r) => r.id === srProdSnap.json.id);
  check(
    '검색: 당시 레시피 스냅샷이 있으면(현재 레시피 값 70과 다름) 스냅샷의 값(100)을 우선 사용',
    srResult3?.estimated?.some((e) => e.key === 'polyol_kg' && e.source === 'snapshot'),
    JSON.stringify(srResult3)
  );
  // 레시피도 연결 안 된 기록은 보충하지 않는다(추정 금지) - 비교 대상 변수 없음으로 남아야 한다.
  const srProdNoRecipe = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA_SEARCHFALLBACK', worker: TEST_QA_WORKER, lot: 'TEST_QA_SEARCHFALLBACK_2', materials: srFiller,
  });
  const srSearch2 = await api('POST', '/search/similarity', { conditions: { polyol_kg: 70 }, filters: { product_type: 'TEST_QA_SEARCHFALLBACK' }, limit: 20 });
  const srResult2 = srSearch2.json?.results?.find((r) => r.id === srProdNoRecipe.json.id);
  check('검색: 레시피도 연결 안 된 기록은 Polyol 값을 추정하지 않음(비교 불가 유지)', srResult2?.matched_count === 0 && srResult2.basis === 'actual', JSON.stringify(srResult2));
  await api('DELETE', `/production/${srProdSnap.json.id}`);
  await api('DELETE', `/production/${srProdId}`);
  await api('DELETE', `/production/${srProdNoRecipe.json.id}`);
  await api('DELETE', `/recipes/${srRecipeId}`);
  await api('DELETE', `/materials/${srPol}`);
  await api('DELETE', `/materials/${srMdi}`);

  // ---------- 온습도 조회 장소 설정 + 외부 날씨 참고값 조회 - 좌표가 어디서도 새지 않는지 집중 검증 ----------
  // 실제 위치가 아니라 임의의(바다 한가운데 근방) 테스트용 좌표만 쓰고, 끝나면 반드시 미설정으로 되돌린다.
  let wl = await api('PUT', '/settings/weather-location', { name: 'TEST_QA_더미장소', input_type: 'latlon', latitude: 999, longitude: 20 });
  check('온습도 조회 장소: 위도 범위 벗어나면 거부(400)', wl.status === 400, JSON.stringify(wl.json));

  wl = await api('PUT', '/settings/weather-location', { name: 'TEST_QA_더미장소', input_type: 'latlon', latitude: 10.1234, longitude: 20.5678, timezone: 'Asia/Seoul' });
  check('온습도 조회 장소: 테스트용 임의 좌표로 저장 성공', wl.status === 200, JSON.stringify(wl.json));

  wl = await api('GET', '/settings/weather-location');
  check('온습도 조회 장소: 관리자 설정 조회에는 좌표가 그대로 보임(이 화면만 예외)', wl.json?.configured === true && wl.json?.latitude === 10.1234 && wl.json?.longitude === 20.5678, JSON.stringify(wl.json));

  wl = await api('PUT', '/settings/weather-location', { name: 'TEST_QA_축약형', input_type: 'plus_code', plus_code: 'CJ2P+2V' });
  check('온습도 조회 장소: 축약형 Plus Code는 거부(GPS로 대체하지 않음)', wl.status === 400, JSON.stringify(wl.json));

  wl = await api('PUT', '/settings/weather-location', { name: 'TEST_QA_전체코드', input_type: 'plus_code', plus_code: '7FG49QCJ+2V' });
  check('온습도 조회 장소: 전체 Plus Code는 표준 디코드로 저장 성공', wl.status === 200, JSON.stringify(wl.json));
  wl = await api('GET', '/settings/weather-location');
  check('온습도 조회 장소: Plus Code 저장 후 조회에도 디코드된 좌표가 보임', wl.json?.plus_code === '7FG49QCJ+2V' && typeof wl.json?.latitude === 'number', JSON.stringify(wl.json));

  // 좌표가 설정된 상태에서 날씨를 조회해도 응답에 좌표가 전혀 포함되지 않아야 한다(외부 호출 성공 여부와 무관).
  const wx = await api('GET', `/weather/lookup?date=2026-09-01&time=12:00`);
  const wxText = JSON.stringify(wx.json);
  check('외부 날씨 조회: 응답에 위도·경도·Plus Code가 전혀 포함되지 않음', !/lat|lon|plus_code|10\.1234|20\.5678/i.test(wxText), wxText);
  check('외부 날씨 조회: available 필드로 성공/실패를 알림(좌표 없이도 알 수 있음)', typeof wx.json?.available === 'boolean', wxText);
  if (wx.json?.available) {
    check('외부 날씨 조회: 성공 시 관측값이 아니라 모델/예보임을 data_kind로 명시', wx.json.data_kind === 'model' || wx.json.data_kind === 'forecast', wxText);
  } else {
    check('외부 날씨 조회: 실패해도 이유(reason)를 안내(몰래 대체하지 않음)', typeof wx.json?.reason === 'string', wxText);
  }

  await api('DELETE', '/settings/weather-location');
  wl = await api('GET', '/settings/weather-location');
  check('온습도 조회 장소: 미설정으로 되돌리면 configured=false', wl.json?.configured === false, JSON.stringify(wl.json));
  const wxUnset = await api('GET', '/weather/lookup?date=2026-09-01&time=12:00');
  check('외부 날씨 조회: 위치 미설정이면 자동 조회 없이 안내만(location_not_set)', wxUnset.json?.available === false && wxUnset.json?.reason === 'location_not_set', JSON.stringify(wxUnset.json));

  // ---------- 생산기록에 외부 날씨 참고값 저장·조회 - 좌표는 저장하지 않고, 항목별 출처·원래 자동값을 보존 ----------
  const wxMat = await findOrCreateMaterial('TEST_QA_WEATHER_MAT');
  let wp = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA_WEATHER', worker: TEST_QA_WORKER, lot: 'TEST_QA_WEATHER_1',
    production_time: '14:30', materials: [{ material_id: wxMat, amount: 1 }],
    outdoor_temp_c: 21.5, outdoor_humidity_pct: 60, outdoor_temp_source: 'auto_weather', outdoor_humidity_source: 'manual',
    weather_meta: { provider: 'open-meteo', data_kind: 'model', observed_at: '2026-09-01T05:00:00Z', queried_for: '2026-09-01T14:30:00+09:00', auto_temp_c: 21.5, auto_humidity_pct: 55 },
  });
  check('생산기록: 외부 날씨 참고값 포함 저장 성공', wp.status === 201, JSON.stringify(wp.json));
  const wxProdId = wp.json.id;
  wp = await api('GET', `/production/${wxProdId}`);
  check(
    '생산기록: 발포 시각·온습도·항목별 출처가 그대로 저장됨(습도만 현장 입력으로 바뀜)',
    wp.json?.production_time === '14:30' && wp.json?.outdoor_temp_c === 21.5 && wp.json?.outdoor_temp_source === 'auto_weather' && wp.json?.outdoor_humidity_source === 'manual',
    JSON.stringify(wp.json)
  );
  check(
    '생산기록: 현장 입력으로 바뀐 뒤에도 원래 자동값(auto_humidity_pct=55)이 weather_meta에 보존됨',
    wp.json?.weather_meta?.auto_humidity_pct === 55,
    JSON.stringify(wp.json?.weather_meta)
  );
  check('생산기록: 좌표는 어디에도 저장되지 않음', !JSON.stringify(wp.json).match(/latitude|longitude/i), JSON.stringify(wp.json));
  await api('DELETE', `/production/${wxProdId}`);
  await api('DELETE', `/materials/${wxMat}`);

  // ---------- 정리: TEST_QA_* 로 식별되는 데이터만 삭제 ----------
  await api('DELETE', `/defects/${defectId}`);
  await api('PUT', `/quality/${winterId}`, { results: {} }); // quality_results 비우기(전용 삭제 API 없음)
  const delWinter = await api('DELETE', `/production/${winterId}`);
  const delSummer = await api('DELETE', `/production/${summerId}`);
  check('테스트 데이터 정리: 생산기록 삭제', delWinter.status === 200 && delSummer.status === 200, `${delWinter.status}/${delSummer.status}`);
  await api('DELETE', `/recipes/${recipeId}`);
  await api('DELETE', `/materials/${polId}`);
  await api('DELETE', `/materials/${mdiId}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    console.log('FAILED:');
    for (const f of failed) console.log(` - ${f.name} ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
