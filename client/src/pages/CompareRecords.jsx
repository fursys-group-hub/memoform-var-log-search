import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { formatAmount, formatKg } from '../lib/units.js';
import { sumByRole, POLYOL_ROLES, MDI_ROLES, computeLiquidRatioDisplay, computeLiquidRatioValue } from '../lib/foam.js';
import { loadFullRecord, effectiveSubComponents } from '../lib/loadFullRecord.js';
import { qualityStatusLabel, qualityStatusClass } from '../lib/qualityStatus.js';
import {
  compareAmount, compareNumber, compareValue, compareText, unionByKey, formatDiff,
  materialKey, componentKey, totalMassKg, isEmpty, pairMaterialsByRole,
} from '../lib/recordCompare.js';

const STATUS_LABEL = { in_progress: '진행 중', confirmed: '효과 확인', unresolved: '미해결' };

// 비교표 한 행 = { key, label, aText, bText, diffText, diffCls, isSame, indent? }
// 데스크톱은 표, 모바일은 카드(A·B 값과 차이를 함께 표시) - 어느 쪽이든 가로 넘침이 생기지 않게 한다.
function CompareTable({ rows, emptyText }) {
  if (rows.length === 0) return <p className="empty">{emptyText || '표시할 항목이 없습니다.'}</p>;
  return (
    <>
      <div className="desktop-table">
        <table>
          <thead><tr><th>항목</th><th>A 기록</th><th>B 기록</th><th>B−A 비교</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td style={r.indent ? { paddingLeft: 28, color: 'var(--text-muted)' } : r.bold ? { fontWeight: 700 } : undefined}>{r.label}</td>
                <td>{r.aText}</td>
                <td>{r.bText}</td>
                <td className={r.diffCls}>{r.diffText}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-cards">
        {rows.map((r) => (
          <div className="mobile-card" key={r.key} style={r.indent ? { marginLeft: 14 } : undefined}>
            <div style={{ fontWeight: r.bold ? 700 : 600, fontSize: 13, marginBottom: 4 }}>{r.label}</div>
            <div className="row"><span className="k">A</span><span>{r.aText}</span></div>
            <div className="row"><span className="k">B</span><span>{r.bText}</span></div>
            <div className="row"><span className="k">차이</span><span className={r.diffCls}>{r.diffText}</span></div>
          </div>
        ))}
      </div>
    </>
  );
}

// 기본정보는 비교(동일/다름 판정)를 하지 않고 A·B 값만 나란히 표기한다.
function InfoTable({ rows }) {
  if (rows.length === 0) return <p className="empty">표시할 항목이 없습니다.</p>;
  return (
    <>
      <div className="desktop-table">
        <table>
          <thead><tr><th>항목</th><th>A 기록</th><th>B 기록</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}><td>{r.label}</td><td>{r.aText}</td><td>{r.bText}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-cards">
        {rows.map((r) => (
          <div className="mobile-card" key={r.key}>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{r.label}</div>
            <div className="row"><span className="k">A</span><span>{r.aText}</span></div>
            <div className="row"><span className="k">B</span><span>{r.bText}</span></div>
          </div>
        ))}
      </div>
    </>
  );
}

// 접기/펼치기 가능한 비교 구역 - diffOnly 필터로 행이 모두 사라지면 구역 자체를 숨긴다.
function CompareSection({ title, rows, open, onToggle, emptyText, children }) {
  if (rows && rows.length === 0 && !children) return null;
  return (
    <details className="card compare-section" open={open} onToggle={(e) => onToggle(e.target.open)}>
      <summary className="section-title detail-summary">{title}{rows ? ` (${rows.length})` : ''}</summary>
      {children || <CompareTable rows={rows} emptyText={emptyText} />}
    </details>
  );
}

function DefectCard({ d, varLabelMap }) {
  return (
    <div className="mat-card" style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <strong style={{ fontSize: 13 }}>{d.occurred_at} · {d.defect_type_label || '미입력'}</strong>
        <span className="badge">{STATUS_LABEL[d.status] || d.status}</span>
      </div>
      <div style={{ fontSize: 12, marginTop: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{d.description || '미입력'}</div>
      {d.cause && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>원인: {d.cause}</div>}
      {d.action_taken && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>조치: {d.action_taken}</div>}
      {d.result_after && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>결과: {d.result_after}</div>}
      {d.variable_changes?.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {d.variable_changes.map((c, i) => (
            <div key={i} className="detail-kv-row" style={{ fontSize: 12 }}>
              <span className="k">{varLabelMap[c.variable_key]?.label || c.variable_key}</span>
              <span>{c.before_value ?? '-'} → {c.after_value ?? '-'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CompareRecords() {
  const [searchParams, setSearchParams] = useSearchParams();
  const aId = searchParams.get('a') || '';
  const bId = searchParams.get('b') || '';
  const [records, setRecords] = useState([]);
  const [pickerFor, setPickerFor] = useState(null); // 'a' | 'b' | null
  const [pickerFilter, setPickerFilter] = useState({ product_type: '', lot: '', from: '', to: '' });
  const [aData, setAData] = useState(null);
  const [bData, setBData] = useState(null);
  const [aLoading, setALoading] = useState(false);
  const [bLoading, setBLoading] = useState(false);
  const [aError, setAError] = useState('');
  const [bError, setBError] = useState('');
  const [diffOnly, setDiffOnly] = useState(false);
  const [openSections, setOpenSections] = useState({ info: true, materials: true, conditions: true, quality: true, defects: true, recipe: false });

  useEffect(() => { api.get('/production?limit=300').then(setRecords).catch(() => {}); }, []);

  useEffect(() => {
    if (!aId) { setAData(null); return; }
    setALoading(true); setAError('');
    loadFullRecord(aId).then(setAData).catch((e) => setAError(e.message)).finally(() => setALoading(false));
  }, [aId]);
  useEffect(() => {
    if (!bId) { setBData(null); return; }
    setBLoading(true); setBError('');
    loadFullRecord(bId).then(setBData).catch((e) => setBError(e.message)).finally(() => setBLoading(false));
  }, [bId]);

  // 상세 화면의 [비교에 추가]로 들어온 경우(?add=ID) - A가 비어 있으면 A로, 아니면 B로 넣는다.
  useEffect(() => {
    const addId = searchParams.get('add');
    if (!addId) return;
    setSearchParams((p) => {
      const slot = p.get('a') ? 'b' : 'a';
      p.delete('add');
      p.set(slot, addId);
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectSlot(slot, id) {
    setSearchParams((p) => { p.set(slot, String(id)); return p; });
    setPickerFor(null);
  }
  function clearSlot(slot) {
    setSearchParams((p) => { p.delete(slot); return p; });
  }
  function swap() {
    setSearchParams((p) => {
      const a = p.get('a');
      const b = p.get('b');
      if (b) p.set('a', b); else p.delete('a');
      if (a) p.set('b', a); else p.delete('b');
      return p;
    });
  }

  const productTypes = useMemo(() => [...new Set(records.map((r) => r.product_type).filter(Boolean))], [records]);
  const pickerRecords = useMemo(() => records
    .filter((r) => !pickerFilter.product_type || r.product_type === pickerFilter.product_type)
    .filter((r) => !pickerFilter.lot || `${r.specimen_no || ''} ${r.lot || ''}`.toLowerCase().includes(pickerFilter.lot.toLowerCase()))
    .filter((r) => !pickerFilter.from || r.production_date >= pickerFilter.from)
    .filter((r) => !pickerFilter.to || r.production_date <= pickerFilter.to)
    .slice(0, 100), [records, pickerFilter]);
  const pickerColumns = [
    { key: 'production_date', label: '발포일' },
    { key: 'product_type', label: '제품' },
    { key: 'specimen_no', label: '시편번호', render: (r) => r.specimen_no || (r.lot ? `LOT ${r.lot}` : '-') },
    { key: 'recipe_name', label: '레시피', render: (r) => r.recipe_name || '-' },
    { key: 'status', label: '검사 판정', render: (r) => <span className={`badge ${qualityStatusClass(r)}`}>{qualityStatusLabel(r)}</span> },
  ];

  const varLabelMap = useMemo(() => {
    const defs = aData?.varDefs || bData?.varDefs || [];
    return Object.fromEntries(defs.map((v) => [v.variable_key, v]));
  }, [aData, bData]);

  function slotLabel(data, loading, error, id) {
    if (!id) return null;
    if (loading) return { text: '불러오는 중…' };
    if (error) return { text: `오류: ${error}` };
    if (!data) return null;
    const p = data.production;
    return {
      text: `${p.production_date} · ${p.product_type || '미입력'} · 시편 ${p.specimen_no || p.lot || '-'}`,
      sub: `레시피: ${data.recipe?.name || p.recipe_name_snapshot || '-'}`,
    };
  }
  const aSummary = slotLabel(aData, aLoading, aError, aId);
  const bSummary = slotLabel(bData, bLoading, bError, bId);

  // 기본정보는 동일/다름을 판정은 하지만(차이 필터 적용), 색으로 증감을 표시하지 않고 값만 나란히 표기한다.
  const infoRows = useMemo(() => {
    if (!aData || !bData) return [];
    const a = aData.production, b = bData.production;
    const aPass = aData.quality.find((q) => q.item_key === 'pass_fail')?.value_text || '';
    const bPass = bData.quality.find((q) => q.item_key === 'pass_fail')?.value_text || '';
    const fields = [
      ['production_date', '발포일', a.production_date, b.production_date],
      ['production_time', '발포 시각', a.production_time, b.production_time],
      ['product_type', '제품', a.product_type, b.product_type],
      ['specimen', '시편번호', a.specimen_no || (a.lot ? `LOT ${a.lot}` : ''), b.specimen_no || (b.lot ? `LOT ${b.lot}` : '')],
      ['recipe', '연결 레시피', aData.recipe?.name || a.recipe_name_snapshot || '', bData.recipe?.name || b.recipe_name_snapshot || ''],
      ['pass_fail', '검사 판정', aPass, bPass],
      ['worker', '작업자', a.worker || '', b.worker || ''],
      ['note', '비고', a.note || '', b.note || ''],
    ];
    return fields.map(([key, label, av, bv]) => {
      const aText = isEmpty(av) ? '미입력' : String(av);
      const bText = isEmpty(bv) ? '미입력' : String(bv);
      return { key, label, aText, bText, isSame: aText === bText };
    });
  }, [aData, bData]);

  const materialRows = useMemo(() => {
    if (!aData || !bData) return [];
    const rows = [];
    const am = aData.production.materials || [];
    const bm = bData.production.materials || [];
    const aTotal = totalMassKg(am);
    const bTotal = totalMassKg(bm);
    const totalResult = compareAmount(aTotal, aTotal != null ? 'kg' : '', bTotal, bTotal != null ? 'kg' : '');
    const totalDiff = formatDiff(totalResult);
    rows.push({
      key: 'total', label: '원료 총 중량', bold: true,
      aText: aTotal != null ? formatKg(aTotal) : '미입력', bText: bTotal != null ? formatKg(bTotal) : '미입력',
      diffText: totalDiff.text, diffCls: totalDiff.cls, isSame: totalResult.kind === 'same',
    });
    const aPol = sumByRole(am, POLYOL_ROLES), aMdi = sumByRole(am, MDI_ROLES);
    const bPol = sumByRole(bm, POLYOL_ROLES), bMdi = sumByRole(bm, MDI_ROLES);
    const aRatio = computeLiquidRatioValue(aPol, aMdi);
    const bRatio = computeLiquidRatioValue(bPol, bMdi);
    const ratioResult = compareNumber(aRatio, bRatio);
    const ratioDiff = formatDiff(ratioResult);
    rows.push({
      key: 'ratio', label: '액비', bold: true,
      aText: aRatio != null ? computeLiquidRatioDisplay(aPol, aMdi) : '계산 불가', bText: bRatio != null ? computeLiquidRatioDisplay(bPol, bMdi) : '계산 불가',
      diffText: ratioDiff.text, diffCls: ratioDiff.cls, isSame: ratioResult.kind === 'same',
    });

    // 원료 행은 항상 '폴리올(그 하위 항목) > MDI(그 하위 항목) > 기타' 순서로 구성한다. 폴리올/MDI는 각
    // 기록에 해당 역할 원료가 정확히 1개씩일 때는 이름·식별자가 달라도(제품별로 다른 원료를 쓴 경우) 같은
    // 배합군으로 짝지어 비교한다 - 모호하면(여러 개면) 추측하지 않고 식별자로만 매칭한다.
    const pairedEntries = pairMaterialsByRole(am, bm, POLYOL_ROLES, MDI_ROLES);

    for (const { key, a, b, roleLabel } of pairedEntries) {
      const sameName = a?.material_name && a.material_name === b?.material_name;
      const label = roleLabel
        ? (sameName ? `${roleLabel} (${a.material_name})` : `${roleLabel} (A: ${a?.material_name || '-'} / B: ${b?.material_name || '-'})`)
        : (a?.material_name || b?.material_name || key);
      const result = compareAmount(a?.amount, a?.unit, b?.amount, b?.unit);
      const { text, cls } = formatDiff(result);
      rows.push({
        key: `m-${key}`, label,
        aText: a ? formatAmount(a.amount, a.unit) : '-', bText: b ? formatAmount(b.amount, b.unit) : '-',
        diffText: text, diffCls: cls, isSame: result.kind === 'same',
      });
      // 폴리올/MDI를 역할로 짝지은 경우 두 기록의 원료가 서로 다를 수 있으므로, 하위 구성은 각자의 원료
      // 기준으로 따로 가져와 비교한다(식별자가 같을 때도 이 방식이 그대로 맞는다).
      const aMatId = a?.material_id;
      const bMatId = b?.material_id;
      const aSub = aMatId ? effectiveSubComponents(aData, aMatId) : { components: [], source: null };
      const bSub = bMatId ? effectiveSubComponents(bData, bMatId) : { components: [], source: null };
      if (aSub.components.length === 0 && bSub.components.length === 0) continue;
      for (const sc of unionByKey(aSub.components, bSub.components, componentKey)) {
        const cName = sc.a?.component_name || sc.b?.component_name || sc.key;
        const cResult = compareAmount(sc.a?.amount, sc.a?.unit, sc.b?.amount, sc.b?.unit);
        const { text: ct, cls: ccls } = formatDiff(cResult);
        const aNote = sc.a && aSub.source === 'material_baseline' ? ' (현재 설정 참고)' : '';
        const bNote = sc.b && bSub.source === 'material_baseline' ? ' (현재 설정 참고)' : '';
        rows.push({
          key: `m-${key}-c-${sc.key}`, label: cName, indent: true,
          aText: sc.a ? `${formatAmount(sc.a.amount, sc.a.unit)}${aNote}` : '-',
          bText: sc.b ? `${formatAmount(sc.b.amount, sc.b.unit)}${bNote}` : '-',
          diffText: ct, diffCls: ccls, isSame: cResult.kind === 'same',
        });
      }
    }
    return rows;
  }, [aData, bData]);

  const conditionRows = useMemo(() => {
    if (!aData || !bData) return [];
    const av = Object.fromEntries((aData.production.variables || []).map((v) => [v.variable_key, v]));
    const bv = Object.fromEntries((bData.production.variables || []).map((v) => [v.variable_key, v]));
    const keys = [...new Set([...Object.keys(av), ...Object.keys(bv)])];
    return keys.map((key) => {
      const def = varLabelMap[key];
      const label = def?.label || key;
      const unit = def?.unit || '';
      const aVal = av[key] ? av[key].value_number ?? av[key].value_text : '';
      const bVal = bv[key] ? bv[key].value_number ?? bv[key].value_text : '';
      const result = compareValue(aVal, bVal);
      const { text, cls } = formatDiff(result, unit ? ` ${unit}` : '');
      return {
        key: `v-${key}`, label: `${label}${unit ? ` (${unit})` : ''}`,
        aText: isEmpty(aVal) ? '미입력' : `${aVal}${unit ? ` ${unit}` : ''}`,
        bText: isEmpty(bVal) ? '미입력' : `${bVal}${unit ? ` ${unit}` : ''}`,
        diffText: text, diffCls: cls, isSame: result.kind === 'same',
      };
    });
  }, [aData, bData, varLabelMap]);

  const qualityRows = useMemo(() => {
    if (!aData || !bData) return [];
    return unionByKey(aData.quality, bData.quality, (q) => q.item_key).map(({ key, a, b }) => {
      const label = a?.item_label || b?.item_label || key;
      const unit = a?.unit || b?.unit || '';
      const aVal = a ? a.value_number ?? a.value_text : '';
      const bVal = b ? b.value_number ?? b.value_text : '';
      const result = compareValue(aVal, bVal);
      const { text, cls } = formatDiff(result, unit ? ` ${unit}` : '');
      return {
        key: `q-${key}`, label: `${label}${unit ? ` (${unit})` : ''}`,
        aText: isEmpty(aVal) ? '미입력' : `${aVal}${unit ? ` ${unit}` : ''}`,
        bText: isEmpty(bVal) ? '미입력' : `${bVal}${unit ? ` ${unit}` : ''}`,
        diffText: text, diffCls: cls, isSame: result.kind === 'same',
      };
    });
  }, [aData, bData]);

  const defectCountRow = useMemo(() => {
    if (!aData || !bData) return null;
    const result = compareNumber(aData.defects.length, bData.defects.length, 0);
    const { text, cls } = formatDiff(result);
    return { key: 'defect-count', label: '불량 대응 건수', aText: `${aData.defects.length}건`, bText: `${bData.defects.length}건`, diffText: text, diffCls: cls, isSame: result.kind === 'same' };
  }, [aData, bData]);

  const recipeRows = useMemo(() => {
    if (!aData || !bData) return [];
    const rows = [];
    const aName = aData.recipe?.name || '';
    const bName = bData.recipe?.name || '';
    const nameResult = compareText(aName, bName);
    const nameDiff = formatDiff(nameResult);
    rows.push({ key: 'recipe-name', label: '레시피명', bold: true, aText: aName || '미입력', bText: bName || '미입력', diffText: nameDiff.text, diffCls: nameDiff.cls, isSame: nameResult.kind === 'same' });
    const am = aData.recipe?.materials || [];
    const bm = bData.recipe?.materials || [];
    for (const { key, a, b } of unionByKey(am, bm, materialKey)) {
      const name = a?.material_name || b?.material_name || key;
      const result = compareAmount(a?.amount, a?.unit, b?.amount, b?.unit);
      const { text, cls } = formatDiff(result);
      rows.push({ key: `rm-${key}`, label: name, aText: a ? formatAmount(a.amount, a.unit) : '-', bText: b ? formatAmount(b.amount, b.unit) : '-', diffText: text, diffCls: cls, isSame: result.kind === 'same' });
    }
    return rows;
  }, [aData, bData]);

  function applyFilter(rows) {
    return diffOnly ? rows.filter((r) => !r.isSame) : rows;
  }
  // '차이 있는 항목만' 선택 시 기본정보도 동일한 행은 숨긴다.
  const filteredInfo = applyFilter(infoRows);
  const filteredMaterials = applyFilter(materialRows);
  const filteredConditions = applyFilter(conditionRows);
  const filteredQuality = applyFilter(qualityRows);
  const filteredRecipe = applyFilter(recipeRows);
  const defectsDiffer = defectCountRow && !defectCountRow.isSame;
  const showDefects = !diffOnly || defectsDiffer;
  const showInfo = !diffOnly || filteredInfo.length > 0;

  const ready = !!aData && !!bData;
  const nothingToShow = ready && diffOnly && !showInfo
    && filteredMaterials.length === 0 && filteredConditions.length === 0
    && filteredQuality.length === 0 && filteredRecipe.length === 0 && !showDefects;

  function toggle(key, open) { setOpenSections((s) => ({ ...s, [key]: open })); }

  return (
    <div>
      <div className="page-header">
        <h1>발포기록 비교</h1>
        <p>두 발포기록(A·B)을 나란히 비교합니다. 조회만 하며 원본 기록은 바뀌지 않습니다.</p>
      </div>

      <div className="grid grid-2" id="compare-picker">
        {['a', 'b'].map((slot) => {
          const summary = slot === 'a' ? aSummary : bSummary;
          const label = slot === 'a' ? 'A 기록' : 'B 기록';
          return (
            <div className="card" key={slot}>
              <div className="section-title" style={{ marginTop: 0 }}>{label}</div>
              {summary ? (
                <>
                  <div style={{ fontSize: 13 }}>{summary.text}</div>
                  {summary.sub && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{summary.sub}</div>}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <button className="btn-ghost" onClick={() => setPickerFor(slot)}>교체</button>
                    <button className="btn-ghost" onClick={() => clearSlot(slot)}>선택 해제</button>
                  </div>
                </>
              ) : (
                <button className="btn-primary" onClick={() => setPickerFor(slot)}>{label} 선택하기</button>
              )}
            </div>
          );
        })}
      </div>

      <div className="toolbar">
        <button className="btn-ghost" onClick={swap} disabled={!aId || !bId}>A↔B 바꾸기</button>
        <span className="spacer" />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
          <input type="checkbox" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} style={{ width: 'auto' }} />
          차이 있는 항목만
        </label>
      </div>

      {pickerFor && (
        <div className="modal-backdrop" onClick={() => setPickerFor(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <h2>{pickerFor === 'a' ? 'A' : 'B'} 기록 선택</h2>
            <div className="grid grid-3" style={{ marginBottom: 4 }}>
              <select value={pickerFilter.product_type} onChange={(e) => setPickerFilter((f) => ({ ...f, product_type: e.target.value }))}>
                <option value="">제품 전체</option>
                {productTypes.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <input placeholder="시편번호/LOT 검색" value={pickerFilter.lot} onChange={(e) => setPickerFilter((f) => ({ ...f, lot: e.target.value }))} />
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="date" aria-label="시작일" value={pickerFilter.from} onChange={(e) => setPickerFilter((f) => ({ ...f, from: e.target.value }))} />
                <input type="date" aria-label="종료일" value={pickerFilter.to} onChange={(e) => setPickerFilter((f) => ({ ...f, to: e.target.value }))} />
              </div>
            </div>
            <ResponsiveTable
              columns={pickerColumns} rows={pickerRecords} rowKey={(r) => r.id} onRowClick={(r) => selectSlot(pickerFor, r.id)}
              emptyText="조건에 맞는 발포기록이 없습니다."
            />
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setPickerFor(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}

      {(aError || bError) && <div className="error-text">{aError || bError}</div>}

      {!ready && !aLoading && !bLoading && (
        <div className="card"><p className="empty">A·B 기록을 모두 선택하면 비교 내용이 표시됩니다.</p></div>
      )}
      {(aLoading || bLoading) && <div className="card"><p className="empty">불러오는 중…</p></div>}

      {ready && nothingToShow && (
        <div className="card"><p className="empty">비교 항목에 차이가 없습니다.</p></div>
      )}

      {ready && (
        <>
          {showInfo && (
            <CompareSection title="기본정보" rows={filteredInfo} open={openSections.info} onToggle={(o) => toggle('info', o)}>
              <InfoTable rows={filteredInfo} />
            </CompareSection>
          )}
          <CompareSection title="실제 투입 원료 (원료 총 중량·액비 포함)" rows={filteredMaterials} open={openSections.materials} onToggle={(o) => toggle('materials', o)} />
          <CompareSection title="생산조건" rows={filteredConditions} open={openSections.conditions} onToggle={(o) => toggle('conditions', o)} />
          <CompareSection title="품질검사 결과" rows={filteredQuality} open={openSections.quality} onToggle={(o) => toggle('quality', o)} />
          {showDefects && (
            <details className="card compare-section" open={openSections.defects} onToggle={(e) => toggle('defects', e.target.open)}>
              <summary className="section-title detail-summary">불량 대응</summary>
              <CompareTable rows={[defectCountRow]} />
              <div className="grid grid-2" style={{ marginTop: 10 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>A 기록 불량 대응</div>
                  {aData.defects.length === 0 ? <p className="empty">없음</p> : aData.defects.map((d) => <DefectCard key={d.id} d={d} varLabelMap={varLabelMap} />)}
                </div>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>B 기록 불량 대응</div>
                  {bData.defects.length === 0 ? <p className="empty">없음</p> : bData.defects.map((d) => <DefectCard key={d.id} d={d} varLabelMap={varLabelMap} />)}
                </div>
              </div>
            </details>
          )}
          <CompareSection title="연결레시피(참고용 - 테스트 발포 중량)" rows={filteredRecipe} open={openSections.recipe} onToggle={(o) => toggle('recipe', o)} />
        </>
      )}
    </div>
  );
}
