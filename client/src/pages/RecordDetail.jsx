import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { sumByRole, POLYOL_ROLES, MDI_ROLES, computeLiquidRatioDisplay } from '../lib/foam.js';
import { sumByUnit, formatAmount, formatKg, isNonMassUnit } from '../lib/units.js';
import { scaleComponents } from '../lib/bom.js';
import { loadSearchContext, markSearchInactive } from '../lib/searchContext.js';
import { diffMaterials, diffVariables, subComponentsChanged, changedComponentKeys, materialChangeKey, hasBaseline } from '../lib/baselineDiff.js';
import { loadFullRecord } from '../lib/loadFullRecord.js';
import { splitIssueValue } from '../lib/qualityVerdict.js';
import { PermissionButton } from '../components/PermissionGate.jsx';

const STATUS_LABEL = { in_progress: '진행 중', confirmed: '효과 확인', unresolved: '미해결' };
const statusBadgeClass = (s) => (s === 'confirmed' ? 'badge-ok' : s === 'unresolved' ? 'badge-warn' : 'badge');
const isMobileViewport = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches;

function fmt(v) {
  return v === '' || v === null || v === undefined ? '미입력' : v;
}

function KV({ label, value, unit }) {
  const display = value === '' || value === null || value === undefined ? '미입력' : `${value}${unit ? ` ${unit}` : ''}`;
  return (
    <div className="detail-kv-row">
      <span className="k">{label}</span>
      <span>{display}</span>
    </div>
  );
}

// 긴 메모는 줄바꿈하고, 일정 길이를 넘으면 줄여 보여주되 [더 보기]로 전체를 확인할 수 있게 한다.
function TextBlock({ label, value, limit = 150 }) {
  const [expanded, setExpanded] = useState(false);
  const text = value === '' || value === null || value === undefined ? null : String(value);
  const isLong = text && text.length > limit;
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {text ? (isLong && !expanded ? `${text.slice(0, limit)}…` : text) : '미입력'}
        {isLong && (
          <button className="btn-ghost" style={{ marginLeft: 6, padding: '2px 8px', minHeight: 'auto', fontSize: 11 }} onClick={() => setExpanded((v) => !v)}>
            {expanded ? '접기' : '더 보기'}
          </button>
        )}
      </div>
    </div>
  );
}

// before/after 두 목록을 key로 매칭해 비교행을 만든다. 단위가 다르거나 값이 한쪽이라도 없으면
// '변경됨'으로 강조하지 않는다 - 잘못된 차이를 계산해 보여주지 않기 위함이다.
function compareRows(beforeItems, afterItems, keyFn, labelFn, valueFn, unitFn) {
  const beforeMap = Object.fromEntries((beforeItems || []).map((i) => [keyFn(i), i]));
  const afterMap = Object.fromEntries((afterItems || []).map((i) => [keyFn(i), i]));
  const keys = [...new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)])];
  return keys.map((k) => {
    const b = beforeMap[k];
    const a = afterMap[k];
    const bVal = b ? valueFn(b) : null;
    const aVal = a ? valueFn(a) : null;
    const bUnit = b ? unitFn(b) || '' : '';
    const aUnit = a ? unitFn(a) || '' : '';
    const comparable = bVal !== null && bVal !== undefined && bVal !== '' && aVal !== null && aVal !== undefined && aVal !== '' && bUnit === aUnit;
    const changed = comparable && String(bVal) !== String(aVal);
    const unitMismatch = !!bUnit && !!aUnit && bUnit !== aUnit;
    return { key: k, label: labelFn(b || a), bVal, bUnit, aVal, aUnit, changed, unitMismatch };
  });
}

function CompareTable({ rows }) {
  if (rows.length === 0) return <div className="empty">비교할 항목 없음</div>;
  return (
    <ResponsiveTable
      columns={[
        { key: 'label', label: '항목' },
        { key: 'before', label: '조치 전', render: (r) => (r.bVal == null || r.bVal === '' ? '미입력' : `${r.bVal}${r.bUnit ? ` ${r.bUnit}` : ''}`) },
        {
          key: 'after',
          label: '조치 후',
          render: (r) => (
            <span style={r.changed ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>
              {r.aVal == null || r.aVal === '' ? '미입력' : `${r.aVal}${r.aUnit ? ` ${r.aUnit}` : ''}`}
              {r.unitMismatch && <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}> (단위 다름)</span>}
            </span>
          ),
        },
      ]}
      rows={rows}
      rowKey={(r) => r.key}
    />
  );
}

// 생산기록(①~③) + 품질검사(④) + 불량 대응(⑤)을 한 화면에서 읽기 전용으로 보여주는 상세 내용.
// 독립 주소(/records/:id, 검색·시편목록·불량대응에서 이동)와 대시보드·생산기록 통합 화면의 팝업
// 양쪽에서 함께 쓴다 - embedded=true면 팝업 모드(뒤로가기/이전·다음 대신 닫기 버튼, 수정은
// onEdit 콜백 우선 사용 - 안 주어지면 기존처럼 /production으로 이동).
export function RecordDetailView({ id, embedded = false, onClose, onEdit }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [state, setState] = useState({ status: 'loading' });
  const [openSections, setOpenSections] = useState(() => {
    const mobile = isMobileViewport();
    return { materials: !mobile, conditions: !mobile, quality: !mobile, defects: !mobile };
  });
  const requestRef = useRef(0);
  const infoRef = useRef(null);
  const materialsRef = useRef(null);
  const qualityRef = useRef(null);
  const defectsRef = useRef(null);

  function load() {
    const reqId = ++requestRef.current;
    setState({ status: 'loading' });
    loadFullRecord(id)
      .then(async ({ production, quality, defects, varDefs, recipe, materialBomCache }) => {
        // 조치 후 시편이 연결된 대응이 있으면, 비교에 쓸 그 시편의 생산/검사 정보도 가져온다.
        const afterIds = [...new Set(defects.filter((d) => d.after_production_id).map((d) => d.after_production_id))];
        const afterEntries = await Promise.all(
          afterIds.map(async (aid) => {
            const [prod, qual] = await Promise.all([
              api.get(`/production/${aid}`).catch(() => null),
              api.get(`/quality/${aid}`).catch(() => []),
            ]);
            return [aid, prod ? { production: prod, quality: qual } : null];
          })
        );
        const afterProductions = Object.fromEntries(afterEntries.filter(([, v]) => v));
        if (reqId !== requestRef.current) return;
        setState({ status: 'ready', production, quality, defects, varDefs, recipe, afterProductions, materialBomCache });
      })
      .catch((e) => {
        if (reqId !== requestRef.current) return;
        if (String(e.message) === 'not_found') setState({ status: 'notfound' });
        else setState({ status: 'error', message: e.message });
      });
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 검색(유사조건) 결과에서 들어온 경우에만 '검색 결과로' + 이전/다음 기록을 제공한다.
  // sessionStorage에는 조건 값과 결과 id 목록만 있으므로 여기서도 대외비 데이터는 다루지 않는다.
  const searchCtx = loadSearchContext();
  const resultIds = Array.isArray(searchCtx?.resultIds) ? searchCtx.resultIds : null;
  const hasList = searchCtx?.active === true && !!resultIds && resultIds.length > 0;
  const curIdx = hasList ? resultIds.indexOf(Number(id)) : -1;
  const prevId = hasList && curIdx > 0 ? resultIds[curIdx - 1] : null;
  const nextId = hasList && curIdx >= 0 && curIdx < resultIds.length - 1 ? resultIds[curIdx + 1] : null;
  // 생산기록의 [유사 기록 찾기]로 시작된 검색 결과에서 들어온 경우, 그 기준 기록과 자동으로 매칭해
  // 발포기록 비교로 바로 넘어갈 수 있게 한다(기준 기록 자신을 보고 있을 때는 대상에서 뺀다).
  const compareOriginId = hasList && searchCtx?.originId != null && Number(searchCtx.originId) !== Number(id) ? Number(searchCtx.originId) : null;
  // 설정(원료 관리)의 '사용 중인 기록' 목록에서 들어온 경우, 뒤로가기를 누르면 그 목록이 있는
  // 설정 화면으로 돌아간다(설정 화면은 모듈 캐시로 그 목록을 그대로 유지하고 있다).
  const fromMaterialImpact = location.state?.from === 'material-impact';
  const backTarget = fromMaterialImpact ? '/settings' : hasList ? '/search' : '/production';
  const backLabel = fromMaterialImpact ? '설정으로' : hasList ? '검색 결과로' : '기록 목록으로';
  // 팝업 모드(embedded)에서는 뒤로가기 대신 닫기만 제공한다(배경 목록의 검색조건·스크롤은 그대로 유지됨).
  const goBack = embedded ? (onClose || (() => {})) : () => navigate(backTarget);
  const backBtnLabel = embedded ? '닫기' : `← ${backLabel}`;

  function scrollToSection(key) {
    if (key === 'materials') setOpenSections((s) => ({ ...s, materials: true, conditions: true }));
    else if (key !== 'info') setOpenSections((s) => ({ ...s, [key]: true }));
    const ref = { info: infoRef, materials: materialsRef, quality: qualityRef, defects: defectsRef }[key];
    requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function setAllSections(open) {
    setOpenSections({ materials: open, conditions: open, quality: open, defects: open });
  }

  if (state.status === 'loading') {
    return (
      <div>
        <button className="btn-ghost" onClick={goBack}>{backBtnLabel}</button>
        <p className="empty">불러오는 중…</p>
      </div>
    );
  }

  if (state.status === 'notfound') {
    return (
      <div>
        <div className="page-header"><h1>기록을 찾을 수 없음</h1></div>
        <div className="card">
          <p className="empty">요청한 기록(ID: {id})을 찾을 수 없습니다. 삭제되었거나 주소가 올바르지 않을 수 있습니다.</p>
          <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
            <button className="btn-ghost" onClick={goBack}>{embedded ? '닫기' : backLabel}</button>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div>
        <div className="page-header"><h1>조회 실패</h1></div>
        <div className="card">
          <p className="error-text">{state.message || '알 수 없는 오류가 발생했습니다.'}</p>
          <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
            <button className="btn-primary" onClick={load}>다시 시도</button>
            <button className="btn-ghost" onClick={goBack}>{embedded ? '닫기' : backLabel}</button>
          </div>
        </div>
      </div>
    );
  }

  const { production: p, quality, defects, varDefs, recipe, afterProductions, materialBomCache } = state;
  const varLabel = Object.fromEntries(varDefs.map((v) => [v.variable_key, v]));
  const passFail = quality.find((q) => q.item_key === 'pass_fail');
  const defectStatuses = [...new Set(defects.map((d) => d.status))];

  // 원료 하위 항목 - 이 기록에서 바꾼 값 > 레시피에서 바꾼 값 > 원료 기준값 순으로 적용(작성 화면과 동일한 우선순위).
  const ownSubMap = Object.fromEntries((p.sub_overrides || []).map((o) => [o.material_id, o.components || []]));
  const recipeSubMap = Object.fromEntries((recipe?.sub_overrides || []).map((o) => [o.material_id, o.components || []]));
  function effectiveBom(materialId) {
    if (materialId in ownSubMap) return ownSubMap[materialId];
    if (materialId in recipeSubMap) return recipeSubMap[materialId];
    return materialBomCache?.[materialId] || [];
  }

  const actualMaterials = p.materials || [];
  const polyolSum = sumByRole(actualMaterials, POLYOL_ROLES);
  const mdiSum = sumByRole(actualMaterials, MDI_ROLES);
  const liquidRatio = polyolSum != null || mdiSum != null ? computeLiquidRatioDisplay(polyolSum, mdiSum) : null;
  const totalLines = sumByUnit(actualMaterials);

  const recipeDisplay = recipe
    ? `${recipe.name}${recipe.version_label ? ` · ${recipe.version_label}` : ''}`
    : p.recipe_name_snapshot
    ? `${p.recipe_name_snapshot} (당시 기록, 현재 레시피 정보 없음)`
    : null;

  // 기준(레시피/이전 발포기록) 대비 변경값 강조 - 저장 시점에 보존된 비교 기준(baseline_snapshot)을 쓴다.
  // 원본 레시피가 그 뒤 바뀌어도 이 기록의 비교 기준은 달라지지 않는다. 불러오기 기준이 없으면 추측하지 않는다.
  const savedBaseline = p.baseline_snapshot || null;
  const baselineActive = hasBaseline(savedBaseline);
  const materialDiff = baselineActive
    ? diffMaterials(savedBaseline.materials, actualMaterials)
    : { changedKeys: new Set(), addedKeys: new Set(), added: [], removed: [] };
  const currentVarValues = Object.fromEntries(p.variables.map((v) => [v.variable_key, v.value_number ?? v.value_text]));
  const variableDiff = baselineActive ? diffVariables(savedBaseline.variables, currentVarValues) : new Set();

  const qualityGroups = {};
  for (const q of quality) {
    const key = q.inspected_at || '날짜 미기록';
    (qualityGroups[key] ||= []).push(q);
  }

  return (
    <div>
      <div className="record-detail-top">
        <div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{p.product_type || '미입력'} · 시편 {p.specimen_no || p.lot || '-'}</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            {p.production_date}
            {passFail && <span className={`badge ${passFail.value_text === '합격' ? 'badge-ok' : 'badge-warn'}`} style={{ marginLeft: 8 }}>{passFail.value_text}</span>}
            {defectStatuses.map((s) => (
              <span key={s} className={`badge ${statusBadgeClass(s)}`} style={{ marginLeft: 6 }}>{STATUS_LABEL[s] || s}</span>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!embedded && hasList && (
            <>
              <button className="btn-ghost" disabled={prevId == null} onClick={() => prevId != null && navigate(`/records/${prevId}`)}>← 이전 기록</button>
              <button className="btn-ghost" disabled={nextId == null} onClick={() => nextId != null && navigate(`/records/${nextId}`)}>다음 기록 →</button>
            </>
          )}
          <button className="btn-ghost" onClick={goBack}>{embedded ? '닫기' : backLabel}</button>
          <PermissionButton pageKey="production" action="edit" onClick={() => (onEdit ? onEdit(p.id) : navigate(`/production?open=${p.id}`))}>수정</PermissionButton>
        </div>
      </div>

      <div className="toolbar">
        <button className="btn-ghost" onClick={() => scrollToSection('info')}>기본정보</button>
        <button className="btn-ghost" onClick={() => scrollToSection('materials')}>원료·조건</button>
        <button className="btn-ghost" onClick={() => scrollToSection('quality')}>품질검사</button>
        <button className="btn-ghost" onClick={() => scrollToSection('defects')}>불량 대응</button>
        <span className="spacer" />
        <button className="btn-ghost" onClick={() => setAllSections(true)}>전체 펼치기</button>
        <button className="btn-ghost" onClick={() => setAllSections(false)}>전체 접기</button>
        <button className="btn-ghost" onClick={() => { markSearchInactive(); navigate(`/search?fromProduction=${p.id}`); }}>이 조건으로 유사검색</button>
        <button
          className="btn-ghost"
          onClick={() => navigate(compareOriginId != null ? `/compare?a=${compareOriginId}&b=${p.id}` : `/compare?add=${p.id}`)}
        >
          {compareOriginId != null ? '기준 기록과 비교' : '비교에 추가'}
        </button>
      </div>

      <div className="section-title" style={{ marginTop: 0 }} ref={infoRef}>기본정보</div>
      <div className="card">
        <div className="grid grid-2">
          <KV label="제품" value={p.product_type} />
          <KV label="시편번호" value={p.specimen_no} />
          <KV label="발포일" value={p.production_date} />
          {p.lot && <KV label="과거 LOT" value={p.lot} />}
          <KV label="기록자" value={p.worker} />
          <KV label="연결 레시피" value={recipeDisplay} />
          {p.size && <KV label="사이즈(과거)" value={p.size} />}
        </div>
        <TextBlock label="특이사항" value={p.note} />
        {p.blend_downloads?.length > 0 && (
          <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
            블럭 배합 계산 PNG 다운로드: {p.blend_downloads.map((d) => d.downloaded_at).join(', ')}
          </div>
        )}
      </div>

      <details className="card detail-section" ref={materialsRef} open={openSections.materials} onToggle={(e) => setOpenSections((s) => ({ ...s, materials: e.target.open }))}>
        <summary className="section-title detail-summary">실제 투입 원료</summary>
        {actualMaterials.length === 0 ? (
          <div className="empty">기록된 원료 없음</div>
        ) : (
          <>
            <ResponsiveTable
              columns={[
                { key: 'material_name', label: '원료명' },
                { key: 'role', label: '역할', render: (m) => m.role || '미입력' },
                {
                  key: 'amount', label: '투입량',
                  render: (m) => {
                    const key = materialChangeKey(m);
                    const changed = materialDiff.changedKeys.has(key);
                    const added = materialDiff.addedKeys.has(key);
                    if (!changed && !added) return formatAmount(m.amount, m.unit);
                    const baseRow = changed ? savedBaseline.materials.find((bm) => materialChangeKey(bm) === key) : null;
                    return (
                      <span className="diff-changed">
                        {changed && baseRow ? `기준값 ${formatKg(baseRow.amount)} → 기록값 ${formatAmount(m.amount, m.unit)}` : formatAmount(m.amount, m.unit)}
                        <span className="badge badge-changed" style={{ marginLeft: 6 }}>{added ? '추가' : '변경'}</span>
                      </span>
                    );
                  },
                },
              ]}
              rows={actualMaterials}
              rowKey={(m) => m.id}
            />
            {actualMaterials.filter((m) => m.material_id).map((m) => {
              const comps = effectiveBom(m.material_id);
              const baseComps = savedBaseline?.subComponents?.[m.material_id];
              // 이 기록에서 '하위 항목 편집'으로 직접 고친 원료만 변경으로 표시한다(own override가 있는지로 판별).
              // 레시피·원료 기본값은 그 뒤 바뀔 수 있으므로, 직접 수정 흔적이 없으면 비교하지 않는다(레시피 수정이
              // 과거 기록의 비교 기준을 건드리지 않게 하고, 원료 기본값·레시피 차이를 직접 수정으로 오인하지 않게 함).
              const hasOwnOverride = m.material_id in ownSubMap;
              const bomChanged = baselineActive && hasOwnOverride && subComponentsChanged(baseComps, comps);
              if (comps.length === 0 && !bomChanged) return null;
              const { rows: scaledRows, error: scaleError } = scaleComponents(comps, Number(m.amount), m.unit);
              const compChangedKeys = baselineActive && hasOwnOverride ? changedComponentKeys(baseComps, comps) : new Set();
              return (
                <details key={m.id} style={{ marginTop: 8 }}>
                  <summary style={{ fontSize: 12, color: 'var(--primary-dark)', cursor: 'pointer' }}>
                    {m.material_name} 하위 구성 보기{bomChanged && <span className="diff-changed" style={{ marginLeft: 6 }}>하위 구성 변경</span>}
                  </summary>
                  <div style={{ marginTop: 6 }}>
                    {scaleError ? (
                      <div className="error-text">{scaleError}</div>
                    ) : (
                      scaledRows.map((c) => {
                        const compChanged = compChangedKeys.has(String(c.component_material_id ?? c.material_id));
                        const rawDisplay = isNonMassUnit(c.unit) ? `${c.amount} ${c.unit}` : formatKg(c.amount);
                        const calcDisplay = isNonMassUnit(c.scaledUnit) ? `${c.scaledAmount} ${c.scaledUnit}` : formatKg(c.scaledAmount);
                        return (
                          <div key={c.id} className="detail-kv-row">
                            <span className={compChanged ? 'k diff-changed' : 'k'}>{c.component_name}</span>
                            <span className={compChanged ? 'diff-changed' : undefined}>({rawDisplay}) {calcDisplay}</span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </details>
              );
            })}
            {materialDiff.removed.length > 0 && (
              <div className="diff-removed-box">
                <strong style={{ color: 'var(--danger)' }}>삭제된 원료 (기준 대비)</strong>
                {materialDiff.removed.map((m, i) => (
                  <div key={i} className="detail-kv-row">
                    <span className="k">{m.name || m.material_name}</span>
                    <span>{formatKg(m.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ fontSize: 13, marginTop: 10 }}>총량: {totalLines.length ? totalLines.join(' + ') : '0'}</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>기록된 액비: {liquidRatio || '역할 지정 원료 없음(계산 불가)'}</div>
          </>
        )}
      </details>

      <details className="card detail-section" open={openSections.conditions} onToggle={(e) => setOpenSections((s) => ({ ...s, conditions: e.target.open }))}>
        <summary className="section-title detail-summary">생산조건</summary>
        {(() => {
          const sourceBadge = (src) => (src === 'manual'
            ? <span className="badge" style={{ marginLeft: 6 }}>현장 입력</span>
            : src === 'auto_weather'
              ? <span className="badge" style={{ marginLeft: 6, background: '#eef5ff' }}>외부 참고값</span>
              : null);
          const hasOutdoor = p.outdoor_temp_c != null || p.outdoor_humidity_pct != null;
          // 고정 순서(외부온도/외부습도는 위에서 따로 표시, 나머지는 폴리올·MDI·액비/발포높이 짝으로 2열 배치) -
          // 기타 조건(아래 목록에 없는 변수)은 기존 순서를 그대로 유지한다.
          const PAIRED_KEYS = ['polyol_kg', 'pol_temp_c', 'mdi_kg', 'mdi_temp_c', 'liquid_ratio', 'rise_height_mm'];
          const renderVar = (key) => {
            const def = varLabel[key];
            if (!def) return null;
            const v = p.variables.find((vv) => vv.variable_key === key);
            const label = def.label || key;
            const unit = def.unit;
            const value = v ? (v.value_number ?? v.value_text) : null;
            if (!v || !variableDiff.has(key)) return <KV key={key} label={label} value={value} unit={unit} />;
            const baseVal = savedBaseline.variables?.[key];
            return (
              <div className="detail-kv-row" key={key}>
                <span className="k diff-changed-primary">{label} <span className="badge badge-changed-primary">변경</span></span>
                <span className="diff-changed-primary">기준값 {baseVal} → 기록값 {value === '' || value == null ? '미입력' : value}{unit ? ` ${unit}` : ''}</span>
              </div>
            );
          };
          const otherVars = p.variables.filter((v) => !PAIRED_KEYS.includes(v.variable_key));
          if (!hasOutdoor && p.variables.length === 0) return <div className="empty">기록된 생산조건 없음</div>;
          return (
            <>
              {hasOutdoor && (
                <div className="grid grid-2">
                  <KV label={<>외부온도{sourceBadge(p.outdoor_temp_source)}</>} value={p.outdoor_temp_c} unit="°C" />
                  <KV label={<>외부습도{sourceBadge(p.outdoor_humidity_source)}</>} value={p.outdoor_humidity_pct} unit="%" />
                </div>
              )}
              <div className="grid grid-2">
                {PAIRED_KEYS.map(renderVar)}
              </div>
              {otherVars.length > 0 && (
                <div className="grid grid-2" style={{ marginTop: 8 }}>
                  {otherVars.map((v) => renderVar(v.variable_key))}
                </div>
              )}
            </>
          );
        })()}
      </details>

      <details className="card detail-section" ref={qualityRef} open={openSections.quality} onToggle={(e) => setOpenSections((s) => ({ ...s, quality: e.target.open }))}>
        <summary className="section-title detail-summary">
          품질검사
          {passFail && <span className={`badge ${passFail.value_text === '합격' ? 'badge-ok' : 'badge-warn'}`} style={{ marginLeft: 8 }}>{passFail.value_text}</span>}
          {quality.length > 0 && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }}>측정항목 {quality.length}개</span>}
        </summary>
        {quality.length === 0 ? (
          <div className="empty">검사 기록 없음</div>
        ) : (
          Object.entries(qualityGroups).map(([date, items]) => (
            <div key={date} style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                검사일 {date}{items[0].inspector ? ` · 검사자 ${items[0].inspector}` : ''}
              </div>
              <ResponsiveTable
                columns={[
                  { key: 'item_label', label: '항목' },
                  {
                    key: 'value',
                    label: '측정값',
                    render: (q) => {
                      const raw = q.value_number ?? q.value_text;
                      if (raw === null || raw === undefined || raw === '') return '미입력';
                      if (q.data_type === 'issue_check') {
                        const { state, detail } = splitIssueValue(String(raw));
                        return detail ? `${state} (${detail})` : state;
                      }
                      return `${raw}${q.unit ? ` ${q.unit}` : ''}`;
                    },
                  },
                ]}
                rows={items}
                rowKey={(q) => q.id}
              />
              {items[0].note && <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>비고: {items[0].note}</p>}
            </div>
          ))
        )}
        <div style={{ marginTop: 10 }}>
          <button className="btn-ghost" onClick={() => navigate(`/quality?production_id=${p.id}&return_to=records`)}>
            {quality.length === 0 ? '품질검사 입력' : '품질검사 수정'}
          </button>
        </div>
      </details>

      <details className="card detail-section" ref={defectsRef} open={openSections.defects} onToggle={(e) => setOpenSections((s) => ({ ...s, defects: e.target.open }))}>
        <summary className="section-title detail-summary">
          불량 대응
          {defectStatuses.map((s) => (
            <span key={s} className={`badge ${statusBadgeClass(s)}`} style={{ marginLeft: 6 }}>{STATUS_LABEL[s] || s}</span>
          ))}
          {defects.length > 0 && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }}>({defects.length}건)</span>}
        </summary>
        {defects.length === 0 ? (
          <div className="empty">불량 대응 기록 없음</div>
        ) : (
          defects.map((d) => {
            const afterData = d.after_production_id ? afterProductions[d.after_production_id] : null;
            return (
              <div className="mat-card" key={d.id} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>{d.occurred_at} · {d.defect_type_label || '미입력'}</strong>
                  <span className={`badge ${statusBadgeClass(d.status)}`}>{STATUS_LABEL[d.status] || d.status}</span>
                </div>
                <TextBlock label="불량 내용" value={d.description} />
                <TextBlock label="원인 추정" value={d.cause} />
                <TextBlock label="조치 내용" value={d.action_taken} />
                {d.variable_changes?.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>변경 변수 (변경 전 → 후)</div>
                    {d.variable_changes.map((c, i) => (
                      <div key={i} className="detail-kv-row">
                        <span className="k">{varLabel[c.variable_key]?.label || c.variable_key}</span>
                        <span>{fmt(c.before_value)} → {fmt(c.after_value)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <TextBlock label="조치 후 결과" value={d.result_after} />
                <TextBlock label="작성자" value={d.author} />

                {d.after_production_id && (
                  <details style={{ marginTop: 10 }} open>
                    <summary style={{ fontSize: 12, color: 'var(--primary-dark)', cursor: 'pointer' }}>조치 전후 비교</summary>
                    {afterData ? (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                          조치 후 시편: {afterData.production.specimen_no || afterData.production.lot || `#${d.after_production_id}`} ({afterData.production.production_date})
                        </div>
                        <div style={{ fontSize: 12, fontWeight: 700, margin: '8px 0 4px' }}>원료</div>
                        <CompareTable
                          rows={compareRows(actualMaterials, afterData.production.materials || [], (m) => m.material_name, (m) => m.material_name, (m) => m.amount, (m) => m.unit)}
                        />
                        <div style={{ fontSize: 12, fontWeight: 700, margin: '10px 0 4px' }}>생산조건</div>
                        <CompareTable
                          rows={compareRows(
                            p.variables, afterData.production.variables || [],
                            (v) => v.variable_key, (v) => varLabel[v.variable_key]?.label || v.variable_key,
                            (v) => v.value_number ?? v.value_text, (v) => varLabel[v.variable_key]?.unit
                          )}
                        />
                        <div style={{ fontSize: 12, fontWeight: 700, margin: '10px 0 4px' }}>품질검사</div>
                        <CompareTable
                          rows={compareRows(
                            quality, afterData.quality || [],
                            (q) => q.item_key, (q) => q.item_label,
                            (q) => q.value_number ?? q.value_text, (q) => q.unit
                          )}
                        />
                        <button className="btn-ghost" style={{ marginTop: 8 }} onClick={() => { markSearchInactive(); navigate(`/records/${d.after_production_id}`); }}>조치 후 시편 상세로 이동</button>
                      </div>
                    ) : (
                      <p className="empty">조치 후 시편 정보를 불러오지 못했습니다.</p>
                    )}
                  </details>
                )}
              </div>
            );
          })
        )}
        <div style={{ marginTop: 10 }}>
          <button className="btn-ghost" onClick={() => navigate(`/search?tab=defects&production_id=${p.id}&prefill=1&return_to=records`)}>불량 대응 작성</button>
        </div>
      </details>
    </div>
  );
}

// 독립 주소(/records/:id) 라우트 - 직접 접근·새로고침해도 그대로 동작한다.
export default function RecordDetail() {
  const { id } = useParams();
  return <RecordDetailView id={id} />;
}
