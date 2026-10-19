import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { computeBlendCorrection } from '../lib/blend.js';
import { scaleComponents } from '../lib/bom.js';
import { formatKgAuto, fixedWeightUnit } from '../lib/units.js';
import { MDI_ROLES } from '../lib/foam.js';
import { loadLastWorker, saveLastWorker } from '../lib/lastWorker.js';

// 오투입 조건 요약(초과 투입량/보정 비율)에만 쓰는 표시용 헬퍼 - 부호를 붙여 '+400 g'처럼 보여준다.
function formatSignedKgAuto(kg) {
  const s = formatKgAuto(Math.abs(kg));
  if (s === '-') return s;
  return kg < 0 ? `-${s}` : `+${s}`;
}
function formatSignedPercent(pct) {
  if (!Number.isFinite(pct)) return '-';
  const v = Math.round(pct * 10000) / 10000;
  return `${v > 0 ? '+' : ''}${v}%`;
}

// [세부배합비 보정 계산] - 저장된 레시피를 불러와 목표 총투입량에 맞게 환산하거나, 오투입된 원료의
// 실제 투입량을 입력해 나머지 원료의 추가 투입량을 계산한다. 레시피/원료 테이블은 전혀 수정하지 않고
// 읽기만 하며, 계산 결과만 선택적으로 생산기록에 연결해 저장한다(blend_corrections 테이블).
export default function BlendCorrection() {
  const [recipes, setRecipes] = useState([]);
  const [selectedRecipeId, setSelectedRecipeId] = useState('');
  const [recipeDetail, setRecipeDetail] = useState(null);
  const [loadingRecipe, setLoadingRecipe] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [bomByMaterialId, setBomByMaterialId] = useState({});

  const [targetTotal, setTargetTotal] = useState('');
  const [actuals, setActuals] = useState({});
  const [activeActualKeys, setActiveActualKeys] = useState(new Set());
  const [copyNote, setCopyNote] = useState('');

  const [productions, setProductions] = useState([]);
  const [productionQuery, setProductionQuery] = useState('');
  const [selectedProductionId, setSelectedProductionId] = useState('');
  const [worker, setWorker] = useState(() => loadLastWorker());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get('/recipes').then(setRecipes).catch(() => {});
    api.get('/production?limit=300').then(setProductions).catch(() => {});
  }, []);

  useEffect(() => {
    setTargetTotal('');
    setActuals({});
    setActiveActualKeys(new Set());
    setSaved(false);
    setSaveError('');
    setSelectedProductionId('');
    setCopyNote('');
    if (!selectedRecipeId) { setRecipeDetail(null); return; }
    setLoadingRecipe(true);
    setLoadError('');
    api.get(`/recipes/${selectedRecipeId}`).then(async (detail) => {
      setRecipeDetail(detail);
      // 레시피에 원료별 수정값(sub_overrides)이 없으면 원료 기본 하위 구성(material_components)을 불러온다.
      const overrideIds = new Set((detail.sub_overrides || []).map((o) => o.material_id));
      const need = [...new Set((detail.materials || []).map((m) => m.material_id))]
        .filter((id) => id != null && !overrideIds.has(id));
      const entries = await Promise.all(
        need.map((id) => api.get(`/materials/${id}`).then((d) => [id, d.components || []]).catch(() => [id, []]))
      );
      if (entries.length) setBomByMaterialId((b) => ({ ...b, ...Object.fromEntries(entries) }));
    }).catch((e) => setLoadError(e.message)).finally(() => setLoadingRecipe(false));
  }, [selectedRecipeId]);

  const subOverrideMap = useMemo(
    () => Object.fromEntries((recipeDetail?.sub_overrides || []).map((o) => [o.material_id, o.components])),
    [recipeDetail]
  );
  function effectiveBom(materialId) {
    if (materialId == null) return [];
    if (materialId in subOverrideMap) return subOverrideMap[materialId];
    return bomByMaterialId[materialId] || [];
  }

  const keyOf = (m) => (m.material_id != null ? `id:${m.material_id}` : `name:${m.name}`);
  const materials = useMemo(
    () => (recipeDetail?.materials || []).map((m) => ({
      material_id: m.material_id, name: m.material_name, amount: m.amount, unit: fixedWeightUnit(m.unit), role: m.role,
    })),
    [recipeDetail]
  );

  const actualsByKey = useMemo(() => {
    const out = {};
    for (const key of activeActualKeys) if (actuals[key] !== undefined) out[key] = actuals[key];
    return out;
  }, [actuals, activeActualKeys]);

  const calc = useMemo(() => {
    if (!recipeDetail) return null;
    return computeBlendCorrection(materials, { targetTotalKg: targetTotal, actualsByKey, keyOf });
  }, [materials, targetTotal, actualsByKey, recipeDetail]);

  function toggleActual(key) {
    setActiveActualKeys((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    setActuals((a) => { const n = { ...a }; delete n[key]; return n; });
    setSaved(false);
  }
  function setActualValue(key, value) {
    setActuals((a) => ({ ...a, [key]: value }));
    setSaved(false);
  }

  // 레시피는 유지하되, 입력한 목표 총투입량·실제 투입량·저장 상태만 처음 상태로 되돌린다.
  function resetInputs() {
    setTargetTotal('');
    setActuals({});
    setActiveActualKeys(new Set());
    setSaved(false);
    setSaveError('');
    setCopyNote('');
  }

  // 실제 투입량을 입력한 원료(오투입 대상)만 추려 초과 투입량·보정 비율을 보여준다.
  const misdoseRows = useMemo(() => {
    if (!calc || calc.error) return [];
    return calc.rows.filter((r) => r.actualKg != null && r.baselineKg > 0).map((r) => ({
      ...r, excessKg: r.actualKg - r.baselineKg, ratioPct: (r.actualKg / r.baselineKg - 1) * 100,
    }));
  }, [calc]);

  const additionalTotalKg = useMemo(() => (calc && !calc.error ? calc.rows.reduce((s, r) => s + r.additionalKg, 0) : 0), [calc]);

  async function copyAdditional() {
    if (!calc || calc.error) return;
    const lines = calc.rows.map((r) => `${r.name}: ${formatKgAuto(r.additionalKg)}`);
    lines.push(`합계: ${formatKgAuto(additionalTotalKg)}`);
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyNote('복사되었습니다.');
    } catch {
      setCopyNote('복사에 실패했습니다. 브라우저 권한을 확인하세요.');
    }
  }

  async function saveCorrection() {
    if (!calc || calc.error) return;
    if (!selectedProductionId) { setSaveError('연결할 생산기록을 선택하세요.'); return; }
    setSaving(true);
    setSaveError('');
    try {
      await api.post('/blend-corrections', {
        production_id: Number(selectedProductionId),
        recipe_id: recipeDetail?.id ?? null,
        recipe_name_snapshot: recipeDetail?.name ?? null,
        target_total_kg: targetTotal !== '' ? Number(targetTotal) : null,
        rows: calc.rows,
        warning: calc.warning || null,
        worker: worker || null,
      });
      if (worker) saveLastWorker(worker);
      setSaved(true);
    } catch (e) {
      setSaveError(e.message);
    } finally {
      setSaving(false);
    }
  }

  const filteredProductions = productionQuery
    ? productions.filter((p) => `${p.specimen_no || ''} ${p.lot || ''} ${p.product_type || ''} ${p.recipe_name || ''}`.toLowerCase().includes(productionQuery.toLowerCase()))
    : productions;

  return (
    <div>
      <div className="page-header no-print">
        <h1>세부배합비 보정 계산</h1>
        <p>저장된 레시피를 불러와 목표 총투입량에 맞게 환산하거나, 오투입된 원료의 실제 투입량을 입력하면 나머지 원료의 추가 투입량을 계산합니다. 원본 레시피는 바뀌지 않습니다.</p>
      </div>

      <div className="card no-print">
        <div className="field">
          <label htmlFor="bc-recipe">레시피</label>
          <select id="bc-recipe" value={selectedRecipeId} onChange={(e) => setSelectedRecipeId(e.target.value)}>
            <option value="">선택</option>
            {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        {loadError && <div className="error-text">{loadError}</div>}
      </div>

      {loadingRecipe && <div className="card no-print"><p className="empty">불러오는 중…</p></div>}

      {recipeDetail && !loadingRecipe && (
        <>
          <div className="card no-print">
            <div className="field">
              <label htmlFor="bc-target">목표 총투입량 (kg, 선택)</label>
              <input
                id="bc-target" type="number" step="any" value={targetTotal}
                onChange={(e) => { setTargetTotal(e.target.value); setSaved(false); }}
                placeholder={calc && !calc.error ? `기준 총량 ${formatKgAuto(calc.baselineTotalKg)}` : ''}
              />
            </div>
            <p className="hint-text" style={{ marginTop: -4 }}>
              비워두면 기준 배합 그대로 계산합니다. 원료별 '실제 투입량'을 입력하면 그 원료는 오투입으로 간주해, 더 이상 덜어낼 수 없는 그 양을 기준으로 나머지 원료의 추가 투입량을 다시 계산합니다.
            </p>
          </div>

          {calc?.error && <div className="card no-print"><p className="error-text">{calc.error}</p></div>}

          {calc && !calc.error && (
            <>
              {calc.warning && <div className="card no-print"><p className="error-text">{calc.warning}</p></div>}

              {misdoseRows.length > 0 && (
                <div className="card no-print">
                  <div className="section-title" style={{ marginTop: 0 }}>오투입 보정 조건</div>
                  <table>
                    <thead><tr><th>원료명</th><th>기준 투입량</th><th>실제 투입량</th><th>초과 투입량</th><th>보정 비율</th></tr></thead>
                    <tbody>
                      {misdoseRows.map((r) => (
                        <tr key={r.key}>
                          <td>{r.name}</td>
                          <td>{formatKgAuto(r.baselineKg)}</td>
                          <td>{formatKgAuto(r.actualKg)}</td>
                          <td>{formatSignedKgAuto(r.excessKg)}</td>
                          <td>{formatSignedPercent(r.ratioPct)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="card no-print">
                <div className="section-title" style={{ marginTop: 0 }}>원료별 기준량 · 실제량 · 추가량</div>
                <p className="hint-text" style={{ marginTop: -4 }}>
                  계산은 반올림 전 수치를 그대로 쓰고, 화면 표시만 1kg 미만이면 g 단위로 자동 전환합니다. MDI 원료는 단순 비례 계산값이므로 실제 사용 전 별도 배합(액비) 기준으로 꼭 검증하세요.
                </p>
                <table>
                  <thead><tr><th>원료명</th><th>기준량</th><th>실제량</th><th>추가량</th><th></th></tr></thead>
                  <tbody>
                    {calc.rows.map((r) => {
                      const active = activeActualKeys.has(r.key);
                      const bom = effectiveBom(r.material_id);
                      const isMdi = MDI_ROLES.includes(r.role);
                      return (
                        <Fragment key={r.key}>
                          <tr>
                            <td>
                              {r.name}
                              {isMdi && <span className="badge" style={{ marginLeft: 6 }} title="단순 비례 계산값입니다. 실제 사용 전 배합(액비) 기준으로 별도 검증하세요.">MDI 참고</span>}
                            </td>
                            <td>{formatKgAuto(r.targetKg)}</td>
                            <td>
                              {active ? (
                                <input
                                  type="number" step="any" style={{ width: 100 }}
                                  value={actuals[r.key] ?? ''} onChange={(e) => setActualValue(r.key, e.target.value)}
                                />
                              ) : (r.actualKg != null ? formatKgAuto(r.actualKg) : '-')}
                            </td>
                            <td style={{ fontWeight: 700 }}>{formatKgAuto(r.additionalKg)}</td>
                            <td><button type="button" className="btn-ghost" onClick={() => toggleActual(r.key)}>{active ? '입력 취소' : '실제 투입량 입력'}</button></td>
                          </tr>
                          {bom.length > 0 && (
                            <tr>
                              <td colSpan={5} style={{ paddingTop: 0 }}>
                                <details className="field-details">
                                  <summary>하위 구성 보기 (기준량 {formatKgAuto(r.targetKg)} 기준)</summary>
                                  {(() => {
                                    const { rows: scaled, error: scaleError } = scaleComponents(bom, r.targetKg, 'kg');
                                    if (scaleError) return <div className="error-text" style={{ fontSize: 12 }}>{scaleError}</div>;
                                    return scaled.map((c) => (
                                      <div className="detail-kv-row" key={c.component_material_id}>
                                        <span className="k">{c.component_name}</span>
                                        <span>{c.scaledUnit === 'kg' ? formatKgAuto(c.scaledAmount) : `${c.scaledAmount} ${c.scaledUnit}`}</span>
                                      </div>
                                    ));
                                  })()}
                                </details>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    <tr style={{ fontWeight: 700 }}>
                      <td colSpan={3} style={{ textAlign: 'right' }}>합계</td>
                      <td>{formatKgAuto(additionalTotalKg)}</td>
                      <td></td>
                    </tr>
                  </tbody>
                </table>
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" className="btn-ghost" onClick={copyAdditional}>추가 투입량 복사</button>
                  <button type="button" className="btn-ghost" onClick={() => window.print()}>추가 투입량 인쇄</button>
                  <button type="button" className="btn-ghost" onClick={resetInputs}>계산 초기화</button>
                  {copyNote && <span className="hint-text" style={{ margin: 0 }}>{copyNote}</span>}
                </div>
              </div>

              <div className="print-only">
                <h2>추가 투입량 - {recipeDetail.name}</h2>
                <p>{new Date().toLocaleString('ko-KR')}</p>
                <table>
                  <thead><tr><th>원료명</th><th>추가량</th></tr></thead>
                  <tbody>
                    {calc.rows.map((r) => <tr key={r.key}><td>{r.name}</td><td>{formatKgAuto(r.additionalKg)}</td></tr>)}
                    <tr style={{ fontWeight: 700 }}><td>합계</td><td>{formatKgAuto(additionalTotalKg)}</td></tr>
                  </tbody>
                </table>
                <p style={{ fontSize: 12 }}>주의: 배합 비율을 기준으로 계산한 결과입니다. 실제 발포 전 MDI 반응비 및 공정 조건을 별도 검토해야 합니다.</p>
              </div>

              <div className="card no-print">
                <div className="section-title" style={{ marginTop: 0 }}>생산기록에 연결해 저장</div>
                <p className="hint-text" style={{ marginTop: -4 }}>이 계산 결과만 생산기록에 연결해 보존합니다. 원본 레시피는 바뀌지 않습니다.</p>
                {saveError && <div className="error-text">{saveError}</div>}
                {saved && !saveError && <p className="hint-text" style={{ color: 'var(--ok)' }}>저장되었습니다.</p>}
                <div className="grid grid-2">
                  <div className="field">
                    <label htmlFor="bc-production-q">생산기록 검색 (시편번호/LOT/제품)</label>
                    <input id="bc-production-q" value={productionQuery} onChange={(e) => setProductionQuery(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="bc-production">연결할 생산기록</label>
                    <select id="bc-production" value={selectedProductionId} onChange={(e) => { setSelectedProductionId(e.target.value); setSaved(false); }}>
                      <option value="">선택</option>
                      {filteredProductions.slice(0, 200).map((p) => (
                        <option key={p.id} value={p.id}>{p.production_date} · {p.product_type || ''} · {p.recipe_name || ''} · 시편 {p.specimen_no || p.lot || ''}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="bc-worker">작업자</label>
                    <input id="bc-worker" value={worker} onChange={(e) => setWorker(e.target.value)} />
                  </div>
                </div>
                <button type="button" className="btn-primary" onClick={saveCorrection} disabled={saving}>{saving ? '저장 중…' : '계산 결과 저장'}</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
