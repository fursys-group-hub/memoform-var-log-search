// FoamNote 회귀검사 - 실제 배합값을 쓰지 않는 임의 테스트 데이터만 사용한다.
// 실행: node scripts/regression-test.mjs [baseUrl]  (기본 http://127.0.0.1:8788)
// 서버측(검증/필터/검색) 동작을 curl 대신 fetch로 직접 검사하고,
// 클라이언트 전용 순수함수(단위 합산)는 모듈을 그대로 import해 함께 검증한다.

import { sumByUnit, validateAmount } from '../client/src/lib/units.js';
import { validateNumber } from '../shared/validation.js';

const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const results = [];

function check(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
}

async function api(method, path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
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

async function findOrCreateRecipe(name, body) {
  const list = (await api('GET', `/recipes?include_inactive=1&q=${encodeURIComponent(name)}`)).json || [];
  const existing = list.find((r) => r.name === name);
  if (existing) {
    await api('PUT', `/recipes/${existing.id}`, { ...body, name });
    return existing.id;
  }
  return (await api('POST', '/recipes', { ...body, name })).json?.id;
}

async function main() {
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

  r = await api('POST', '/production', { production_date: '2026-09-01', recipe_id: recipeId, lot: 'TEST_QA_TMP', variables: { polyol_kg: -1 } });
  check('생산 Polyol 음수 서버 거부(400)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/production', { production_date: '2026-09-01', recipe_id: recipeId, lot: 'TEST_QA_TMP', variables: { humidity_pct: 101 } });
  check('생산 습도 101 서버 거부(400, 0~100 범위)', r.status === 400, JSON.stringify(r.json));

  r = await api('POST', '/production', { production_date: '2026-09-01', recipe_id: recipeId, lot: 'TEST_QA_TMP', variables: { material_temp_c: -15 } });
  check('생산 원료온도 음수 허용(온도는 음수 가능)', r.status === 201, JSON.stringify(r.json));
  if (r.status === 201) await api('DELETE', `/production/${r.json.id}`);

  const winterVars = { material_temp_c: 10, room_temp_c: 10, humidity_pct: 30 };
  const summerVars = { material_temp_c: 32, room_temp_c: 32, humidity_pct: 80 };
  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', recipe_id: recipeId, lot: 'TEST_QA_WINTER', variables: winterVars });
  const winterId = r.json?.id;
  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', recipe_id: recipeId, lot: 'TEST_QA_SUMMER', variables: summerVars });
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
    occurred_at: '2026-09-01', product_type: 'TEST_QA', production_id: winterId,
    description: 'TEST_QA_0930 불량 필터 검증',
    variable_changes: [{ variable_key: 'test_qa_custom_flag', before_value: '0', after_value: '1' }],
  });
  const defectId = r.json?.id;
  check('테스트 불량기록 생성(변경 변수 0->1)', r.status === 201 && !!defectId, JSON.stringify(r.json));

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
  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', lot: 'TEST_QA_TEMP', variables: { material_temp_c: 21, mdi_temp_c: 24, pol_temp_c: 22 } });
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

  r = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', lot: 'TEST_QA_PARTIAL', variables: { material_temp_c: 10 } });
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

  // ---------- 4. 저장 안정성(서버 레벨: 동시 업데이트가 검증을 우회하지 않는지) ----------
  r = await api('PUT', `/production/${winterId}`, { production_date: '2026-09-01', recipe_id: recipeId, lot: 'TEST_QA_WINTER', variables: { ...winterVars, humidity_pct: 200 } });
  check('생산 수정 시에도 서버 검증 적용(습도 200 거부)', r.status === 400, JSON.stringify(r.json));
  r = await api('GET', `/production/${winterId}/revisions`);
  check('생산 수정 이력 조회 가능', Array.isArray(r.json));

  r = await api('DELETE', `/production/${winterId}`);
  check('품질/불량 연결된 생산기록 삭제 차단(409)', r.status === 409, JSON.stringify(r.json));

  // ---------- 빠른 시편 기록: 시편번호/기준확정 ----------
  r = await api('POST', '/production', {
    production_date: '2026-09-01', product_type: 'TEST_QA', recipe_id: recipeId,
    specimen_no: 'TEST_QA_SPEC_001', baseline_confirmed: true,
    materials: [{ material_id: polId, amount: 100, role: 'Polyol' }, { material_id: mdiId, amount: 38, role: 'MDI' }],
  });
  const specimenId = r.json?.id;
  check('시편 등록(기준대로 발포, baseline_confirmed=true)', r.status === 201 && !!specimenId, JSON.stringify(r.json));

  r = await api('GET', `/production/${specimenId}`);
  check('시편 조회 시 specimen_no/baseline_confirmed 저장 확인', r.json?.specimen_no === 'TEST_QA_SPEC_001' && r.json?.baseline_confirmed === 1, JSON.stringify(r.json));

  r = await api('GET', `/production?specimen_no=${encodeURIComponent('TEST_QA_SPEC_001')}`);
  check('시편번호 정확일치 검색(중복 확인용)으로 검출', Array.isArray(r.json) && r.json.some((p) => p.id === specimenId), JSON.stringify(r.json));

  r = await api('GET', `/production?specimen_no=${encodeURIComponent('TEST_QA_SPEC_NOPE')}`);
  check('존재하지 않는 시편번호는 0건(중복 아님)', Array.isArray(r.json) && r.json.length === 0, JSON.stringify(r.json));

  r = await api('GET', `/production?q=${encodeURIComponent('TEST_QA_SPEC')}`);
  check('시편번호 부분검색(q) 동작', Array.isArray(r.json) && r.json.some((p) => p.id === specimenId), JSON.stringify(r.json));

  r = await api('POST', '/search/similarity', { conditions: {}, filters: { q: 'TEST_QA_SPEC_001' } });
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
  const disableCheckProd = await api('POST', '/production', { production_date: '2026-09-01', product_type: 'TEST_QA', lot: 'TEST_QA_DISABLE_CHECK' });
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
