// Resend REST API로 메일을 보낸다(SDK 불필요, fetch 한 번). RESEND_API_KEY 시크릿이 없으면(로컬
// 개발 등) 조용히 건너뛴다 - 메일 미설정이 로그인/잠금 처리 자체를 막지 않는다.
export async function sendAdminEmail(env, { to, subject, text }) {
  if (!env.RESEND_API_KEY || !to || to.length === 0) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'FoamNote <onboarding@resend.dev>', to, subject, text }),
    });
    return res.ok;
  } catch {
    return false; // 메일 서비스 장애가 로그인/잠금 처리에 영향을 주지 않는다.
  }
}
