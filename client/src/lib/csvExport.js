// 보안 로그 화면의 '엑셀 다운로드' - 새 라이브러리 없이 CSV로 만든다(UTF-8 BOM 포함, 엑셀에서 한글이
// 깨지지 않게). 기존 pngExport.js의 Blob+anchor 다운로드 패턴을 그대로 쓴다.
function csvCell(value) {
  const s = value == null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// columns: [{ key, label }]. rows: 객체 배열.
export function downloadCsv(filename, rows, columns) {
  const header = columns.map((c) => csvCell(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(',')).join('\n');
  const csv = `${header}\n${body}`;
  const blob = new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
