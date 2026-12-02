// Supabase(Postgres) TLS 연결 소켓.
//
// 왜 필요한가: Supabase DB 인증서는 Supabase 자체 인증기관(Supabase Root 2021 CA)이 발급한 것이라,
// Cloudflare Workers 내장 TLS(공인 인증기관만 신뢰, 사용자 CA 지정 불가)로는 연결이 끊긴다.
// 그래서 암호화 없는 TCP 위에서 순수 JS TLS 1.3 구현(subtls, WebCrypto 사용)으로 직접 TLS를 맺고,
// 서버 인증서는 아래에 고정한 Supabase 루트 인증서로 검증한다(호스트 이름도 검증).
//
// postgres.js 의 `socket` 옵션에 넣을 수 있도록 node net.Socket 비슷한 모양(on/once/write/end/destroy,
// 'data'/'close'/'error'/'drain' 이벤트)으로 감싼다. 이미 TLS가 맺어진 소켓을 돌려주므로 postgres.js
// 쪽 ssl 옵션은 꺼 둔다(SSLRequest는 여기서 보낸다).
import { EventEmitter } from 'node:events';
import { Buffer } from 'node:buffer';
import { startTls, TrustedCert, LazyReadFunctionReadQueue } from 'subtls';

// Supabase Root 2021 CA (유효기간 2021-04-28 ~ 2031-04-26)
// SHA-256 80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA
export const SUPABASE_ROOT_CA = `-----BEGIN CERTIFICATE-----
MIIDxDCCAqygAwIBAgIUbLxMod62P2ktCiAkxnKJwtE9VPYwDQYJKoZIhvcNAQEL
BQAwazELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5l
dyBDYXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJh
c2UgUm9vdCAyMDIxIENBMB4XDTIxMDQyODEwNTY1M1oXDTMxMDQyNjEwNTY1M1ow
azELMAkGA1UEBhMCVVMxEDAOBgNVBAgMB0RlbHdhcmUxEzARBgNVBAcMCk5ldyBD
YXN0bGUxFTATBgNVBAoMDFN1cGFiYXNlIEluYzEeMBwGA1UEAwwVU3VwYWJhc2Ug
Um9vdCAyMDIxIENBMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAqQXW
QyHOB+qR2GJobCq/CBmQ40G0oDmCC3mzVnn8sv4XNeWtE5XcEL0uVih7Jo4Dkx1Q
DmGHBH1zDfgs2qXiLb6xpw/CKQPypZW1JssOTMIfQppNQ87K75Ya0p25Y3ePS2t2
GtvHxNjUV6kjOZjEn2yWEcBdpOVCUYBVFBNMB4YBHkNRDa/+S4uywAoaTWnCJLUi
cvTlHmMw6xSQQn1UfRQHk50DMCEJ7Cy1RxrZJrkXXRP3LqQL2ijJ6F4yMfh+Gyb4
O4XajoVj/+R4GwywKYrrS8PrSNtwxr5StlQO8zIQUSMiq26wM8mgELFlS/32Uclt
NaQ1xBRizkzpZct9DwIDAQABo2AwXjALBgNVHQ8EBAMCAQYwHQYDVR0OBBYEFKjX
uXY32CztkhImng4yJNUtaUYsMB8GA1UdIwQYMBaAFKjXuXY32CztkhImng4yJNUt
aUYsMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAB8spzNn+4VU
tVxbdMaX+39Z50sc7uATmus16jmmHjhIHz+l/9GlJ5KqAMOx26mPZgfzG7oneL2b
VW+WgYUkTT3XEPFWnTp2RJwQao8/tYPXWEJDc0WVQHrpmnWOFKU/d3MqBgBm5y+6
jB81TU/RG2rVerPDWP+1MMcNNy0491CTL5XQZ7JfDJJ9CCmXSdtTl4uUQnSuv/Qx
Cea13BX2ZgJc7Au30vihLhub52De4P/4gonKsNHYdbWjg7OWKwNv/zitGDVDB9Y2
CMTyZKG3XEu5Ghl1LEnI3QmEKsqaCLv12BnVjbkSeZsMnevJPs1Ye6TjjJwdik5P
o/bKiIz+Fq8=
-----END CERTIFICATE-----
`;

// Postgres SSLRequest (길이 8, 코드 80877103) - 서버가 'S'로 답하면 TLS 시작
const SSL_REQUEST = new Uint8Array([0, 0, 0, 8, 4, 210, 22, 47]);
const SSL_ACCEPTED = new Uint8Array([0x53]);

let rootDbPromise;
const rootDb = () => (rootDbPromise ||= TrustedCert.databaseFromPEM(SUPABASE_ROOT_CA));

// transport: { read(): Promise<Uint8Array|undefined>, write(u8): Promise<void>, close(): void }
// (암호화 없는 TCP 연결 - Workers에서는 cloudflare:sockets, 테스트에서는 node:net 으로 만든다)
export async function tlsPgSocket(host, transport) {
  const queue = new LazyReadFunctionReadQueue(() => transport.read());
  // SSLRequest를 먼저 보내고 'S' 응답을 받은 뒤에 TLS를 시작한다(Supabase 풀러는 ClientHello를
  // SSLRequest와 한꺼번에 보내는 방식(pipelining)을 받아주지 않는다).
  await transport.write(SSL_REQUEST);
  const answer = await queue.read(1);
  if (!answer || answer[0] !== SSL_ACCEPTED[0]) {
    transport.close();
    throw new Error('DB 서버가 TLS 연결을 거부했습니다.');
  }
  // Supabase 풀러 인증서(*.pooler.supabase.com)에는 extKeyUsage(serverAuth) 표시가 없다. 표시가 없으면
  // 용도 제한이 없는 것으로 보는 게 표준(RFC 5280)이라 이 항목만 필수로 요구하지 않는다.
  // 체인 서명(루트 CA까지)·유효기간·호스트 이름 검증은 그대로 한다.
  const tls = await startTls(host, await rootDb(), queue.read.bind(queue), (d) => transport.write(d), {
    useSNI: true,
    requireServerTlsExtKeyUsage: false,
  });

  const sock = new EventEmitter();
  sock.readyState = 'open';
  let closed = false;
  const close = (err) => {
    if (closed) return;
    closed = true;
    sock.readyState = 'closed';
    try { transport.close(); } catch {}
    if (err) sock.emit('error', err);
    sock.emit('close');
  };
  // 쓰기는 순서대로 이어 붙인다(TLS 레코드 순서 보장)
  let writing = Promise.resolve();
  sock.write = (chunk, cb) => {
    const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    writing = writing.then(() => tls.write(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)));
    writing.then(() => cb && cb(), (e) => close(e));
    return true;
  };
  sock.end = (chunk) => {
    if (chunk) sock.write(chunk);
    writing.finally(() => close());
    return sock;
  };
  sock.destroy = () => close();
  sock.pause = () => {};
  sock.resume = () => {};
  sock.setKeepAlive = () => {};

  (async () => {
    try {
      for (;;) {
        const d = await tls.read();
        if (d === undefined) break;
        if (d.length) sock.emit('data', Buffer.from(d.buffer, d.byteOffset, d.byteLength));
      }
      close();
    } catch (e) {
      close(closed ? undefined : e);
    }
  })();
  return sock;
}

// Cloudflare Workers용 암호화 없는 TCP transport
export async function workersTransport(host, port) {
  const { connect } = await import('cloudflare:sockets');
  const tcp = connect({ hostname: host, port }, { secureTransport: 'off', allowHalfOpen: false });
  const reader = tcp.readable.getReader();
  const writer = tcp.writable.getWriter();
  return {
    async read() {
      const { value, done } = await reader.read();
      return done ? undefined : value;
    },
    write: (d) => writer.write(d),
    close: () => { tcp.close().catch(() => {}); },
  };
}
