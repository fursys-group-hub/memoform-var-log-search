import { formatKstDisplay } from './kstDate.js';
import { formatKg } from './units.js';

const WIDTH = 1600;
const HEIGHT = 1200;
const FONT = '"Malgun Gothic", sans-serif';

// baseName: 기준 이름, rows: [{ label, polKg, mdiKg }] (4행 고정).
// 생성일시(좌측 상단, 한국시간 초 단위)와 대외비 문구(우측 하단)는 숨김/수정 옵션 없이 항상 함께 그린다.
export function drawBlendResultPng(baseName, rows) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.fillStyle = '#555555';
  ctx.font = `28px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`생성일시 ${formatKstDisplay()}`, 40, 36);

  ctx.fillStyle = '#111111';
  ctx.font = `bold 48px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('블럭 배합 계산 결과', WIDTH / 2, 110);

  ctx.font = `32px ${FONT}`;
  ctx.fillText(`기준: ${baseName || ''}`, WIDTH / 2, 180);

  const tableX = 180;
  const tableY = 300;
  const tableW = WIDTH - tableX * 2;
  const colW = tableW / 4;
  const rowH = 90;
  const headers = ['구분', 'POL kg', 'MDI kg', '원료 총량 kg'];

  // 메인 배합표(화면)와 같은 기준의 아주 연한 항목별 배경 - 헤더/사이즈/폴리올/경화제/총량.
  const COL_BG = ['#F6F2FA', '#F0F7FC', '#FCF4ED', '#F2F8EF']; // 사이즈, 폴리올(POL), 경화제(MDI), 총량
  const HEADER_BG = '#F1F4F8';
  const BORDER = '#E5E7EB';

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 2;

  for (let col = 0; col < 4; col++) {
    ctx.fillStyle = HEADER_BG;
    ctx.fillRect(tableX + colW * col, tableY, colW, rowH);
    ctx.strokeRect(tableX + colW * col, tableY, colW, rowH);
  }
  ctx.fillStyle = '#111111';
  ctx.font = `bold 30px ${FONT}`;
  headers.forEach((h, i) => ctx.fillText(h, tableX + colW * i + colW / 2, tableY + rowH / 2));

  ctx.font = `28px ${FONT}`;
  rows.forEach((r, i) => {
    const y = tableY + rowH * (i + 1);
    const totalKg = r.polKg != null && r.mdiKg != null ? r.polKg + r.mdiKg : null;
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = COL_BG[col];
      ctx.fillRect(tableX + colW * col, y, colW, rowH);
      ctx.strokeRect(tableX + colW * col, y, colW, rowH);
    }
    ctx.fillStyle = '#111111';
    ctx.fillText(r.label, tableX + colW / 2, y + rowH / 2);
    ctx.fillText(r.polKg != null ? formatKg(r.polKg) : '—', tableX + colW * 1 + colW / 2, y + rowH / 2);
    ctx.fillText(r.mdiKg != null ? formatKg(r.mdiKg) : '—', tableX + colW * 2 + colW / 2, y + rowH / 2);
    ctx.fillText(totalKg != null ? formatKg(totalKg) : '—', tableX + colW * 3 + colW / 2, y + rowH / 2);
  });

  ctx.fillStyle = '#c0392b';
  ctx.font = `bold 26px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText('대외비 — 무단 공유·유출 주의', WIDTH - 40, HEIGHT - 36);

  return canvas;
}

export function downloadCanvasPng(canvas, filename) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) { resolve(false); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      resolve(true);
    }, 'image/png');
  });
}
