import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { BOARD_PRODUCTS, BOARD_SEASONS } from '../lib/blendBoard.js';
import { formatKg } from '../lib/units.js';
import { formatKstDisplay } from '../lib/kstDate.js';
import { referenceTotals } from '../lib/blend.js';
import { useIsMobile } from '../lib/useIsMobile.js';
import { useAuth } from '../lib/authContext.jsx';

// 메인 배합판은 읽기 전용이다 - 숫자를 여기서 직접 고치지 않는다. 값을 바꾸려면
// [블럭 배합 계산]에서 계산을 확정한 뒤 이 화면(또는 상세 화면)에서 등록해야 한다.
const QUICK_NAV = [
  { to: '/', label: '배합표' },
  { to: '/production', label: '생산기록' },
  { to: '/quality', label: '품질검사' },
  { to: '/search', label: '검색' },
];

// 메인 배합판 전용 표시 반올림(소수 첫째 자리 고정) - 저장값·계산·상세·다운로드의 정밀도는 그대로 두고
// 여기(칸 안 요약표)에서 보여줄 때만 반올림한다. 미등록(null)은 0이 아니라 '—'로 보여준다.
function formatKg1(v) {
  return v == null ? '—' : Number(v).toFixed(1);
}

export default function BlendBoard() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [slots, setSlots] = useState([]); // [{product_key, season, registration}]
  const [selected, setSelected] = useState(null); // { product_key, season }
  const isMobile = useIsMobile();
  const [gridOpen, setGridOpen] = useState(true); // 전체 5x2 표 - 모바일에서도 기본으로 바로 보여준다
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [revertingId, setRevertingId] = useState(null);
  const [actionError, setActionError] = useState('');

  // 상세 팝업이 다루는 위치(product_key/season)에 등록된 확정 계산의 기준을 따라가 레시피를 찾는다 -
  // 이름으로 추정하지 않고 레시피 기준이면 그대로, 시험발포 기록 기준이면 그 기록의 recipe_id를 쓴다.
  async function resolveRecipeIdForSlot(product_key, season) {
    const slot = slotOf(product_key, season);
    const calc = slot?.registration?.calc;
    if (!calc) return null;
    if (calc.ref_type === 'recipe') return calc.ref_id;
    if (calc.ref_type === 'production') {
      const prod = await api.get(`/production/${calc.ref_id}`);
      return prod?.recipe_id || null;
    }
    return null;
  }

  // ---------- 상세 팝업의 '테스트 발포 기록' - 블럭 사이즈 배합이 아니라 레시피의 시험용 기준 배합(레시피에
  // 등록된 총 원료량 그대로)으로 생산기록 계획값을 채운다(메인 등록된 블럭 배합·원본 레시피는 그대로 둔다).
  // 총량을 임의로 줄이거나 늘리는 입력은 받지 않고(바꾸려면 생산기록 화면의 [액비 변경하기]를 쓴다), 레시피를
  // 바로 확정할 수 있으면 확인 팝업 없이 곧장 생산기록 화면으로 이동한다 - 팝업은 레시피를 자동으로 찾지
  // 못했거나(여러 후보 중 직접 선택 필요) 총량을 계산할 수 없을 때(오류 안내)만 띄운다.
  const [testStarting, setTestStarting] = useState(false); // 버튼 클릭 → 이동 사이의 짧은 조회 중 표시
  const [testStart, setTestStart] = useState(null); // 팝업이 필요한 경우만: { product_key, season, loading, error, recipeId, recipeName, refTotals, needsManualPick, pickQuery, pickResults }

  // 레시피가 정해졌을 때 총량을 계산해 바로 이동한다. 계산할 수 없으면(POL·MDI 역할 원료 누락 등) 그
  // 사유만 보여주는 팝업을 띈다(확인 후 다시 진행할 방법이 없으므로 재입력을 받지 않고 안내만 한다).
  async function tryStartTest(product_key, season, recipeId) {
    const recipe = await api.get(`/recipes/${recipeId}`);
    const refMaterials = (recipe.materials || []).map((m) => ({ name: m.material_name, amount: m.amount, unit: m.unit, role: m.role, calc_group: m.calc_group }));
    const totals = referenceTotals(refMaterials);
    if (!totals?.error) {
      navigate('/production', { state: { testStart: { product_key, season, recipe_id: recipeId, totalKg: totals.totalKg } } });
      return;
    }
    setTestStart({ product_key, season, loading: false, error: '', recipeId, recipeName: recipe.name, refTotals: totals, needsManualPick: false, pickQuery: '', pickResults: [] });
  }

  async function openTestStart(product_key, season) {
    setTestStarting(true);
    try {
      const recipeId = await resolveRecipeIdForSlot(product_key, season);
      if (recipeId) {
        await tryStartTest(product_key, season, recipeId);
      } else {
        // 기준(레시피)을 찾을 수 없다 - 임의로 추정하지 않고 직접 선택을 요구한다.
        const list = await api.get(`/recipes?product_type=${encodeURIComponent(product_key)}`);
        setTestStart({ product_key, season, loading: false, error: '', recipeId: null, recipeName: '', refTotals: null, needsManualPick: true, pickQuery: '', pickResults: list });
      }
    } catch (e) {
      setTestStart({ product_key, season, loading: false, error: e.message, recipeId: null, recipeName: '', refTotals: null, needsManualPick: false, pickQuery: '', pickResults: [] });
    } finally {
      setTestStarting(false);
    }
  }

  // ---------- 상세 팝업의 '블럭 배합 계산' - 그 위치의 기준 레시피를 자동 선택해 계산 화면으로 이동한다.
  // 자동 연결에 실패하면 임의로 추정하지 않고 레시피 선택을 안내하는 상태로만 이동한다.
  async function goToBlendCalc(product_key, season) {
    try {
      const recipeId = await resolveRecipeIdForSlot(product_key, season);
      navigate(recipeId ? `/blend-calc?recipeId=${recipeId}` : '/blend-calc?recipeNotFound=1');
    } catch {
      navigate('/blend-calc?recipeNotFound=1');
    }
  }

  // 수동 선택(또는 오류 뒤 '다른 레시피 선택')에서 레시피를 고른 경우 - 역시 성공하면 팝업 없이 바로 이동한다.
  async function loadTestRecipe(recipeId) {
    const { product_key, season } = testStart;
    setTestStart((t) => (t ? { ...t, loading: true, error: '' } : t));
    try {
      await tryStartTest(product_key, season, recipeId);
    } catch (e) {
      setTestStart((t) => (t ? { ...t, loading: false, error: e.message } : t));
    }
  }

  async function searchTestRecipes(q) {
    setTestStart((t) => (t ? { ...t, pickQuery: q } : t));
    const list = await api.get(`/recipes${q ? `?q=${encodeURIComponent(q)}` : ''}`).catch(() => []);
    setTestStart((t) => (t ? { ...t, pickResults: list } : t));
  }

  function closeTestStart() { setTestStart(null); }

  function load() {
    setLoading(true);
    setError('');
    api.get('/blend-board').then((res) => setSlots(res.slots || [])).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }
  useEffect(load, []);

  function slotOf(product_key, season) {
    return slots.find((s) => s.product_key === product_key && s.season === season) || null;
  }

  function openDetail(product_key, season) {
    setSelected({ product_key, season });
    setActionError('');
    setHistoryLoading(true);
    api.get(`/blend-board/history?product_key=${encodeURIComponent(product_key)}&season=${encodeURIComponent(season)}`)
      .then(setHistory).catch((e) => setActionError(e.message)).finally(() => setHistoryLoading(false));
  }

  function closeDetail() {
    setSelected(null);
    setHistory([]);
    setActionError('');
  }

  // 되돌리기 - 과거 저장본을 가리키는 새 배치를 추가한다(기존 이력은 지우거나 바꾸지 않는다).
  async function revertTo(historyRow) {
    if (!selected || revertingId) return;
    setRevertingId(historyRow.id);
    setActionError('');
    try {
      const current = slotOf(selected.product_key, selected.season);
      await api.post('/blend-board/register', {
        product_key: selected.product_key, season: selected.season, calc_id: historyRow.calc_id,
        expected_current_id: current?.registration?.id ?? null,
      });
      load();
      openDetail(selected.product_key, selected.season);
    } catch (e) {
      setActionError(e.message); // 동시 갱신 충돌 등 - 기존 메인 배합은 그대로 유지된다.
    } finally {
      setRevertingId(null);
    }
  }

  const selectedSlot = selected ? slotOf(selected.product_key, selected.season) : null;
  const selectedCalc = selectedSlot?.registration?.calc || null;

  return (
    <div>
      {/* 제목·설명·출력 버튼을 한 영역에 모아 아래 배합표와 겹치거나 밀리지 않게 한다. */}
      <div className="blend-board-top">
        <div className="page-header" style={{ marginBottom: 6 }}>
          <h1>배합표</h1>
          {/* 모바일은 첫 화면에 표를 먼저 보여주기 위해 설명을 생략한다(PC는 그대로 둔다). */}
          {!isMobile && (
            <p className="no-print">제품 × 계절별 메인 배합판입니다. 숫자는 확정·등록된 계산 저장본 그대로이며, 여기서 직접 수정할 수 없습니다. 칸에 마우스를 올리면 기준명·등록 시각을 볼 수 있고, 클릭하면 상세를 봅니다.</p>
          )}
          <p className="hint-text" style={{ margin: '2px 0 0' }}>P: 폴리올 / M: MDI · 단위 kg (표시는 소수 첫째 자리 반올림, 저장값은 그대로)</p>
        </div>
        <div className="toolbar no-print" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
          {!isMobile && QUICK_NAV.map((item) => (
            <Link key={item.to} to={item.to} className={`btn-ghost${item.to === '/' ? ' active' : ''}`} style={{ textDecoration: 'none', textAlign: 'center' }}>
              {item.label}
            </Link>
          ))}
          <button type="button" className="btn-ghost" onClick={() => window.print()}>출력하기</button>
        </div>
      </div>

      {error && <div className="error-text no-print">{error}</div>}
      {loading ? (
        <p className="empty no-print">불러오는 중…</p>
      ) : (
        <>
        <div className="card blend-board-card">
          {/* 네이티브 <details>는 접혀 있으면 인쇄해도 내용이 안 보인다(브라우저 내부 규칙이라 CSS로
              못 바꿈, 직접 확인함) - 그래서 접기는 일반 토글로 만들고, 인쇄에서는 항상 보이게 한다. */}
          <div
            className="section-title detail-summary no-print mobile-only"
            style={{ marginTop: 0, cursor: 'pointer', minHeight: 44, lineHeight: '44px' }}
            onClick={() => setGridOpen((v) => !v)}
          >
            전체 배합표 (제품×계절) {gridOpen ? '▾' : '▸'}
          </div>
          <div className={gridOpen ? undefined : 'grid-collapsed-mobile'}>
          <table className="blend-board-table">
            <thead>
              <tr>
                <th>제품</th>
                {BOARD_SEASONS.map((s) => <th key={s}>{s}</th>)}
              </tr>
            </thead>
            <tbody>
              {BOARD_PRODUCTS.map((product_key) => (
                <tr key={product_key}>
                  <th scope="row">{product_key}</th>
                  {BOARD_SEASONS.map((season) => {
                    const slot = slotOf(product_key, season);
                    const calc = slot?.registration?.calc;
                    return (
                      <td key={season}>
                        <button type="button" className="blend-board-cell" onClick={() => openDetail(product_key, season)} title={calc ? `${calc.base_name || ''} · ${formatKstDisplay(slot.registration.registered_at)}` : '미등록'}>
                          {calc ? (
                            <table className="blend-board-mini">
                              <thead>
                                <tr><th>사이즈</th><th>P</th><th>M</th><th>합계</th></tr>
                              </thead>
                              <tbody>
                                {(calc.results || []).map((r) => {
                                  // 합계는 반올림 전 저장된 POL+MDI 원본값으로 계산한 뒤, 표시할 때만 반올림한다
                                  // (반올림된 P·M을 더하지 않음 - 둘 다 입력돼야 계산하고, 하나라도 미등록이면 '—').
                                  const total = r.polKg != null && r.mdiKg != null ? r.polKg + r.mdiKg : null;
                                  return (
                                    <tr key={r.label}>
                                      <td>{r.label}</td>
                                      <td>{formatKg1(r.polKg)}</td>
                                      <td>{formatKg1(r.mdiKg)}</td>
                                      <td>{formatKg1(total)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          ) : (
                            <div className="blend-board-empty">미등록</div>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}

      {selected && (
        <div className="modal-backdrop" onClick={closeDetail}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <h2>{selected.product_key} · {selected.season}</h2>
            {actionError && <p className="error-text">{actionError}</p>}
            {!selectedCalc ? (
              <p className="hint-text">이 위치는 아직 등록되지 않았습니다(미등록). [블럭 배합 계산]에서 계산을 확정한 뒤 이 위치에 등록할 수 있습니다.</p>
            ) : (
              <>
                <p style={{ fontSize: 13 }}>
                  기준명: {selectedCalc.base_name || '-'}<br />
                  출처: {selectedCalc.ref_type === 'recipe' ? '레시피' : '시험발포 기록'} (ID {selectedCalc.ref_id})<br />
                  작업자(계산 확정): {selectedCalc.worker || '-'} · 등록자(배치): {selectedSlot.registration.registered_by || '-'}<br />
                  등록일시: {formatKstDisplay(selectedSlot.registration.registered_at)}
                  {(selectedCalc.target_density || selectedCalc.target_hardness) && (
                    <><br />참고 목표(레시피 기준, 합격범위 아님): 밀도 {selectedCalc.target_density || '-'} / 경도 {selectedCalc.target_hardness || '-'}</>
                  )}
                </p>
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead><tr><th>구분</th><th>POL kg</th><th>MDI kg</th><th>합계 kg</th></tr></thead>
                    <tbody>
                      {(selectedCalc.results || []).map((r) => (
                        <tr key={r.label}>
                          <td>{r.label}</td>
                          <td>{r.polKg != null ? formatKg(r.polKg) : '미입력'}</td>
                          <td>{r.mdiKg != null ? formatKg(r.mdiKg) : '미입력'}</td>
                          <td>{r.polKg != null && r.mdiKg != null ? formatKg(r.polKg + r.mdiKg) : '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="hint-text">합계는 저장된 POL+MDI를 그대로 더한 값입니다. 여기서 원료량을 임의로 조정하지 않습니다.</p>

                <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
                  <button className="btn-ghost" onClick={() => openTestStart(selected.product_key, selected.season)} disabled={testStarting}>{testStarting ? '불러오는 중…' : '테스트 발포 기록'}</button>
                  <button className="btn-ghost" onClick={() => goToBlendCalc(selected.product_key, selected.season)}>블럭 배합 계산</button>
                </div>

                <div className="section-title">배치 이력 (되돌리기)</div>
                {historyLoading ? (
                  <p className="empty">불러오는 중…</p>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table>
                      <thead><tr><th>등록일시</th><th>기준명</th><th>등록자</th><th></th></tr></thead>
                      <tbody>
                        {history.map((h, idx) => (
                          <tr key={h.id}>
                            <td>{formatKstDisplay(h.registered_at)}</td>
                            <td>{h.calc?.base_name || '-'}</td>
                            <td>{h.registered_by || '-'}</td>
                            <td>
                              {idx === 0 ? '현재' : can('blend_board', 'create') && (
                                <button className="btn-ghost" style={{ fontSize: 11 }} onClick={() => revertTo(h)} disabled={revertingId === h.id}>
                                  {revertingId === h.id ? '되돌리는 중…' : '이 기록으로 되돌리기'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            <div className="modal-actions"><button className="btn-primary" onClick={closeDetail}>닫기</button></div>
          </div>
        </div>
      )}

      {testStart && (
        <div className="modal-backdrop" onClick={closeTestStart}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <h2>테스트 발포 기록 - {testStart.product_key} · {testStart.season}</h2>
            {testStart.error && <p className="error-text">{testStart.error}</p>}
            {testStart.loading ? (
              <p className="empty">불러오는 중…</p>
            ) : testStart.needsManualPick || !testStart.recipeId ? (
              <>
                <p className="hint-text">이 위치에서 바로 연결되는 레시피 기준을 찾을 수 없습니다. 테스트에 쓸 레시피를 직접 선택하세요.</p>
                <div className="field">
                  <label>레시피 검색</label>
                  <input placeholder="레시피명 검색" value={testStart.pickQuery} onChange={(e) => searchTestRecipes(e.target.value)} />
                </div>
                <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                  {testStart.pickResults.length === 0 ? (
                    <p className="empty" style={{ margin: 0, padding: 10 }}>검색 결과가 없습니다.</p>
                  ) : testStart.pickResults.map((r) => (
                    <button key={r.id} type="button" className="btn-ghost" style={{ display: 'block', width: '100%', textAlign: 'left', borderRadius: 0 }} onClick={() => loadTestRecipe(r.id)}>
                      {r.name}
                    </button>
                  ))}
                </div>
                <div className="modal-actions"><button className="btn-ghost" onClick={closeTestStart}>취소</button></div>
              </>
            ) : (
              // 총량을 계산할 수 있으면 이 팝업을 띄우지 않고 바로 이동하므로(tryStartTest), 여기까지
              // 온 경우는 항상 오류가 있는 경우다 - 다른 레시피를 고르거나 닫는 것 외에 할 수 있는 일이 없다.
              <>
                <p style={{ fontSize: 13 }}>
                  기준 레시피: <strong>{testStart.recipeName}</strong>{' '}
                  <button className="btn-ghost" style={{ fontSize: 11, padding: '2px 6px' }} onClick={() => setTestStart((t) => ({ ...t, needsManualPick: true, pickResults: [] }))}>다른 레시피 선택</button>
                </p>
                <div className="error-text">{testStart.refTotals?.error}</div>
                <div className="modal-actions"><button className="btn-ghost" onClick={closeTestStart}>닫기</button></div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
