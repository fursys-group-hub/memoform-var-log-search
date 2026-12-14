// 사용 안내서 생성기 — FoamNote의 실제 화면(/viewer 뷰어 데모 빌드, 가짜 데이터만 사용)을 헤드리스
// Edge(Chromium 엔진)로 조작해 화면을 찍고, 강조 상자 좌표를 DOM 위치에서 계산해 template.html +
// content.js 로 안내서 HTML 하나를 만든다. BOM EASY트리(tools/guide/capture.js)의 구조를 참고했지만
// FoamNote 코드를 직접 읽어 선택자를 새로 짰다.
//
// 실행:  1) cd client && npm run build && npm run build:demo   (dist, dist-demo 최신화)
//        2) npm install playwright-core --no-save (한 번만)
//        3) node tools/guide/capture.js
// 이 스크립트가 server/index.mjs를 직접 띄우고 끝나면 종료한다(DATABASE_URL은 가짜값 — /viewer는
// 실제 DB를 쓰지 않으므로 서버는 뜨기만 하면 된다). 캡처 대상은 전부 가짜(데모_) 데이터라 결과 HTML에
// 실제 회사 데이터가 들어가지 않는다 — git에 커밋해도 된다.
const { chromium } = require('playwright-core')
const { spawn } = require('child_process')
const fs = require('fs'), path = require('path')
const http = require('http')

const ROOT = path.resolve(__dirname, '../..')
const PORT = 8799
const APP = `http://127.0.0.1:${PORT}/`
const VIEWER = `http://127.0.0.1:${PORT}/viewer`
const OUT = path.join(ROOT, 'client/public/guide/foamnote-guide.html')
const VW = 1600, VH = 900, DPR = 1.25
const EDGE = process.env.CHROME || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'

function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      http.get(url, (res) => { res.resume(); resolve() })
        .on('error', () => {
          if (Date.now() - start > timeoutMs) reject(new Error('server did not start in time'))
          else setTimeout(tryOnce, 300)
        })
    }
    tryOnce()
  })
}

;(async () => {
  const server = spawn(process.execPath, [path.join(ROOT, 'server/index.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'postgres://fake:fake@127.0.0.1:1/fake' },
    stdio: 'ignore',
  })
  server.on('error', (e) => { console.error('server spawn error', e); process.exit(1) })
  try {
    await waitForServer(APP)
  } catch (e) {
    server.kill()
    throw e
  }

  const b = await chromium.launch({ executablePath: EDGE })
  const ctx = await b.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: DPR })
  const pg = await ctx.newPage()
  pg.on('dialog', (d) => d.accept())
  pg.on('pageerror', (e) => console.error('pageerror', e.message))
  const shots = {}, R = {}
  const W = Math.round(VW * DPR), H = Math.round(VH * DPR)
  const wait = (ms) => pg.waitForTimeout(ms)

  const shot = async (key, cap, note) => {
    await wait(250)
    const buf = await pg.screenshot({ type: 'jpeg', quality: 80 })
    shots[key] = { src: 'data:image/jpeg;base64,' + buf.toString('base64'), w: W, h: H, cap, note }
  }
  // sels: CSS 선택자 하나 또는 배열 — 일치하는 요소 전체를 감싸는 사각형(화면 밖은 잘라냄)
  const reg = async (name, sels, pad = 4) => {
    const r = await pg.evaluate(([sels, pad, VW, VH]) => {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
      for (const s of [].concat(sels)) document.querySelectorAll(s).forEach((el) => {
        const c = el.getBoundingClientRect(); if (!c.width && !c.height) return
        x0 = Math.min(x0, c.left); y0 = Math.min(y0, c.top); x1 = Math.max(x1, c.right); y1 = Math.max(y1, c.bottom)
      })
      if (x0 > x1) return null
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(VW, x1 + pad); y1 = Math.min(VH, y1 + pad)
      return [x0, y0, x1 - x0, y1 - y0]
    }, [sels, pad, VW, VH])
    if (!r) throw new Error('region not found: ' + name + ' ' + JSON.stringify(sels))
    R[name] = r.map((v) => Math.round(v * DPR))
  }
  // 텍스트로만 구분되는 버튼(탭 등) — Playwright 로케이터로 찾아 클릭/좌표 등록 둘 다 처리한다.
  const btnByText = (text, exact = true) => pg.locator('button', { hasText: exact ? new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : text }).first()
  const regLoc = async (name, locator, pad = 4) => {
    const box = await locator.boundingBox()
    if (!box) throw new Error('region not found (locator): ' + name)
    R[name] = [box.x - pad, box.y - pad, box.width + pad * 2, box.height + pad * 2].map((v) => Math.round(v * DPR))
  }
  const center = (sel) => pg.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: 'center' }) }, sel)

  // ───────────────────────── sL 로그인 화면 (실제 로그인 - DB 미연결이라 제출은 하지 않는다) ─────────────────────────
  await pg.goto(APP)
  await pg.waitForSelector('#login-username')
  await pg.fill('#login-username', 'demo'); await pg.fill('#login-password', 'demo')
  await reg('a_fields', ['#login-username', '#login-password'], 6)
  await reg('a_btn', 'button[type="submit"]', 4)
  await reg('a_mascot', '.login-mascot-wrap', 8)
  await reg('a_bubble', '.login-mascot-bubble', 4)
  await reg('a_guide', '.login-guide-link', 4)
  await shot('sL', '로그인 화면', '아이디·비밀번호를 입력한 상태(실제 계정은 최종관리자가 만들어 줍니다)')

  // ───────────────────────── /viewer 로 이동 — 이후 모든 화면은 여기서 가짜 데이터로 캡처 ─────────────────────────
  await pg.goto(VIEWER)
  await pg.waitForSelector('.sidebar')
  await wait(400)
  // 데모 공지 팝업이 떠 있으면 이후 모든 클릭을 막으므로 먼저 닫는다(배경을 누르면 닫힘).
  const noticeBackdrop = pg.locator('.modal-backdrop')
  while (await noticeBackdrop.count()) { await noticeBackdrop.click({ position: { x: 5, y: 5 } }); await wait(250) }

  // s00 전체 화면 구성
  await reg('h_brand', '.brand', 4)
  await reg('h_nav', '.nav', 3)
  await reg('h_user', '.sidebar > div:last-child', 3)
  await reg('h_fab', '.help-mascot-fab', 4)
  await shot('s00', '화면 구성', '왼쪽 메뉴 · 로그아웃 · 오른쪽 아래 도움말 마스코트')

  // ───────────────────────── sBB 배합표 ─────────────────────────
  await pg.click('a.nav-link:has-text("배합표")').catch(() => {})
  await pg.waitForSelector('.blend-board-table'); await wait(300)
  await reg('bb_table', '.blend-board-table', 3)
  await regLoc('bb_print', btnByText('출력하기'), 3)
  await shot('sBB0', '배합표 전체', '제품 × 계절 메인 배합판')
  const firstFilledCell = pg.locator('.blend-board-cell').filter({ has: pg.locator('.blend-board-mini') }).first()
  await firstFilledCell.click()
  await pg.waitForSelector('.modal-backdrop .modal'); await wait(200)
  await reg('bb_modal', '.modal-backdrop .modal', 2)
  await regLoc('bb_test', btnByText('테스트 발포 기록'), 3)
  await shot('sBB1', '배합표 상세', '칸을 눌러 본 상세 팝업 · 배치 이력')
  await pg.click('.modal-backdrop .modal .btn-primary:has-text("닫기")').catch(async () => { await pg.keyboard.press('Escape') })
  await wait(150)

  // ───────────────────────── sBC 블럭 배합 계산 ─────────────────────────
  await pg.click('a.nav-link:has-text("블럭 배합 계산")')
  await pg.waitForSelector('#bc-recipe'); await wait(200)
  await reg('c_tabs', '.toolbar', 3)
  await reg('c_select', '#bc-recipe', 3)
  await shot('sBC0', '블럭 배합 계산 · 기준 고르기', '레시피 기준 / 시험발포 기록 기준 중 선택')
  await pg.selectOption('#bc-recipe', { label: '데모_엘라스틱_표준-2026' })
  await pg.waitForSelector('.desktop-table table'); await wait(300)
  await reg('c_sizes', '.grid.grid-2', 2)
  await reg('c_table', '.desktop-table table', 2)
  await shot('sBC1', '사이즈별 목표 계산 결과', 'S·SS·Q·K/KK 별 POL·MDI 투입량이 자동 계산됨')

  // ───────────────────────── sCorr 세부배합비 보정 계산 ─────────────────────────
  await pg.click('a.nav-link:has-text("세부배합비 보정 계산")')
  await pg.waitForSelector('#bc-recipe'); await wait(200)
  await pg.selectOption('#bc-recipe', { label: '데모_엘라스틱_표준-2026' }); await wait(400)
  await reg('x_recipe', '#bc-recipe', 3)
  await reg('x_total', '#bc-simple-total', 3)
  await shot('sCorr0', '세부배합비 보정 · 간단 계산', '기준 혼합량을 확인하고 잘못 넣은 원료·초과량만 입력')

  // ───────────────────────── sPR 생산기록 ─────────────────────────
  await pg.click('a.nav-link:has-text("생산기록")')
  await pg.waitForSelector('.page-header h1'); await wait(300)
  await regLoc('p_start', pg.locator('.card', { hasText: '생산 시작' }).first(), 3)
  await reg('p_stats', '.grid.grid-3', 3)
  await shot('sPR0', '생산기록 대시보드', '생산 시작 바로가기와 오늘 생산 · 미검사 · 조치 대기 현황')
  await reg('p_filter', '.toolbar', 3)
  await regLoc('p_new', pg.locator('#production-new-btn'), 3)
  await shot('sPR1', '생산기록 목록', '기간·제품·시편번호로 검색하고 [+ 생산기록 등록]으로 새로 기록')

  // ───────────────────────── sQ 품질검사 ─────────────────────────
  await pg.click('a.nav-link:has-text("품질검사")')
  await pg.waitForSelector('.page-header h1'); await wait(300)
  await reg('q_picker', 'details.detail-section', 3)
  await shot('sQ0', '품질검사 · 검사 대상 선택', '제품·시편번호·기간으로 발포기록을 찾아 검사 대상으로 선택')

  // ───────────────────────── sSD 유사검색 · 불량 대응 ─────────────────────────
  await pg.click('a.nav-link:has-text("유사검색·불량대응")')
  await pg.waitForSelector('.page-header h1'); await wait(300)
  await reg('sd_tabs', '.toolbar', 3)
  await shot('sSD0', '유사검색', '조건을 입력해 비슷한 과거 기록을 찾는다')
  await btnByText('불량 대응').click(); await wait(300)
  await regLoc('sd_search', pg.locator('#defects-search-btn'), 3)
  await shot('sSD1', '불량 대응', '불량 유형·상태·기간으로 검색하거나 새 불량 대응을 기록')

  // ───────────────────────── sCmp 발포기록 비교 ─────────────────────────
  await pg.click('a.nav-link:has-text("발포기록 비교")')
  await pg.waitForSelector('#compare-picker'); await wait(200)
  await reg('m_picker', '#compare-picker', 3)
  await shot('sCmp0', '발포기록 비교', 'A·B 기록을 각각 골라 원료·조건·품질·불량대응을 나란히 비교')

  // ───────────────────────── sRC 레시피 ─────────────────────────
  await pg.click('a.nav-link:has-text("레시피")')
  await pg.waitForSelector('.card table'); await wait(300)
  await regLoc('r_new', pg.locator('#recipes-new-btn'), 3)
  await reg('r_table', '.card', 2)
  await shot('sRC0', '레시피 목록', '등록된 레시피를 검색하고 [+ 새 레시피]로 추가')
  await pg.click('.card .desktop-table table tbody tr:first-child')
  await pg.waitForSelector('.modal-backdrop .modal'); await wait(300)
  await reg('r_modal', '.modal-backdrop .modal', 2)
  await reg('r_materials', '.material-row', 4)
  await shot('sRC1', '레시피 상세', '원료 구성(배합군 POL/MDI)과 사이즈별 목표 총 원료량')
  await pg.locator('.modal-actions.sticky button:has-text("취소"), .modal-actions.sticky button:has-text("닫기")').first().click().catch(async () => {
    await pg.locator('.modal-backdrop').first().click({ position: { x: 5, y: 5 } })
  })
  await wait(200)

  // ───────────────────────── sNT 공지사항 ─────────────────────────
  await pg.click('a.nav-link:has-text("공지사항")')
  await pg.waitForSelector('.page-header h1'); await wait(300)
  await reg('n_table', '.card', 2)
  await shot('sNT0', '공지사항', '운영 안내를 등록하고 로그인 팝업으로 띄울 수 있다')

  // ───────────────────────── sSet 설정 ─────────────────────────
  await pg.click('a.nav-link:has-text("설정")')
  await pg.waitForSelector('.toolbar'); await wait(300)
  await reg('s_tabs', '.toolbar', 3)
  await shot('sSet0', '설정 · 탭 구성', '원료 관리부터 로그인 메시지까지 여러 기준값을 관리')
  await btnByText('원료 관리').click(); await wait(300)
  await reg('s_materials', '.card', 2)
  await shot('sSet1', '설정 · 원료 관리', '원료 목록과 배합군(역할), 하위 기준값을 관리')

  // ───────────────────────── sPerm 권한 ─────────────────────────
  await pg.click('a.nav-link:has-text("권한")')
  await pg.waitForSelector('.toolbar'); await wait(300)
  await reg('u_tabs', '.toolbar', 3)
  await shot('sPerm0', '권한 · 탭 구성', '사용자·권한 관리, 변경 기록, 보안 로그, 시간외 사용 신청')
  await wait(200)
  await btnByText('권한').click()
  await pg.waitForSelector('.perm-select-all'); await wait(300)
  await reg('u_selectall', '.perm-select-all', 3)
  await reg('u_permtable', '.modal-backdrop table', 2)
  await shot('sPerm1', '권한 설정 표', '열람·기록·수정·삭제 열 머리글에서 전체 선택/해제 가능')
  await pg.locator('.modal-backdrop').first().click({ position: { x: 5, y: 5 } }).catch(() => {})

  // ───────────────────────── sHelp 도움말 마스코트 ─────────────────────────
  await pg.click('.help-mascot-fab'); await pg.waitForSelector('.help-panel'); await wait(300)
  await reg('g_panel', '.help-panel', 2)
  await reg('g_search', '.help-search-input', 3)
  await shot('sHelp0', '도움말 마스코트', '오른쪽 아래 마스코트를 누르면 화면별 도움말을 검색·조회')
  await pg.keyboard.press('Escape').catch(() => {})

  await b.close()
  server.kill()

  const tpl = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8')
  const content = fs.readFileSync(path.join(__dirname, 'content.js'), 'utf8')
  const html = tpl.replace(/__TITLE__/g, 'FoamNote 사용 안내')
    .replace('__MENU__', '배합표 → 블럭 배합 계산 → 세부배합비 보정 계산 → 생산기록 → 품질검사 → 유사검색·불량대응 → 발포기록 비교 → 레시피 → 공지사항 → 설정 → 권한')
    .replace('__DATE__', new Date().toISOString().slice(0, 10).replace(/-/g, '.') + ' 뷰어(데모) 화면 기준 · 가짜 데이터')
    .replace('__SHOTS__', JSON.stringify(shots, null, 1)).replace('__R__', JSON.stringify(R)).replace('__CONTENT__', () => content)
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, html)
  const used = [...content.matchAll(/r:\s*"([a-zA-Z0-9_]+)"/g)].map((m) => m[1]).filter((n) => !R[n])
  console.log('written', OUT, (html.length / 1e6).toFixed(2) + 'MB', 'shots', Object.keys(shots).length, used.length ? 'MISSING ' + used : 'regions ok')
})().catch((e) => { console.error('FAIL', e); process.exit(1) })
