import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// --mode demo (npm run build:demo)로 빌드하면 실제 배포 산출물(dist)과 완전히 분리된 dist-demo에
// 결과물을 만든다 - 실제 서버(server/index.mjs)는 dist만 서빙하므로 이 폴더는 배포에 영향이 없다.
// 데모 빌드는 서버가 /viewer 경로 아래에 그대로 서빙하므로, 자산 경로도 /viewer/ 를 기준으로 만든다.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'demo' ? '/viewer/' : '/',
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8788',
    },
  },
  build: {
    outDir: mode === 'demo' ? 'dist-demo' : 'dist',
  },
  // .env.demo(깃에 커밋되지 않는 .env* 파일)에 의존하지 않고, --mode demo 자체로 데모 빌드 여부를
  // 결정한다 - 저장소를 새로 내려받아도 별도 설정 파일 없이 똑같이 재현된다.
  define: {
    'import.meta.env.VITE_DEMO_MODE': JSON.stringify(mode === 'demo' ? 'true' : 'false'),
  },
}));
