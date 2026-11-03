// Resend REST API로 메일을 보낸다(SDK 불필요, fetch 한 번). RESEND_API_KEY 시크릿이 없으면(로컬
// 개발 등) 조용히 건너뛴다 - 메일 미설정이 로그인/잠금 처리 자체를 막지 않는다.
export async function sendAdminEmail(env, { to, subject, text }) {
  if (!env.RESEND_API_KEY) { console.error('[email] RESEND_API_KEY가 설정되지 않아 발송을 건너뜀'); return false; }
  if (!to || to.length === 0) { console.error('[email] 수신자가 없어 발송을 건너뜀(최종관리자 중 이메일 등록된 계정 없음)'); return false; }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'FoamNote <onboarding@resend.dev>', to, subject, text }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`[email] Resend API 실패: status=${res.status} body=${body}`);
    }
    return res.ok;
  } catch (e) {
    console.error('[email] Resend 호출 중 예외:', e?.message || e); // 메일 서비스 장애가 로그인/잠금 처리에 영향을 주지 않는다.
    return false;
  }
}
