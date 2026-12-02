// 스크립트용 DATABASE_URL 읽기: 환경변수 우선, 없으면 .dev.vars (git 제외 파일)
import fs from 'node:fs';

export function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = new URL('../.dev.vars', import.meta.url);
  const m = fs.existsSync(file) && fs.readFileSync(file, 'utf8').match(/^DATABASE_URL=(.+)$/m);
  if (!m) throw new Error('DATABASE_URL 이 없습니다 (.dev.vars 또는 환경변수).');
  return m[1].trim();
}
