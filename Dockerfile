# FoamNote - 사내 AI Hub(Coolify) 배포용
# 1) 화면(React) 빌드
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
# 사내 서버는 빌드에도 NODE_ENV=production 을 넣는다 → 그대로면 vite(devDependencies)가 설치되지 않아
# 빌드가 실패한다. 이 단계에서만 개발 의존성까지 설치한다(최종 이미지에는 들어가지 않음).
ENV NODE_ENV=development
RUN npm ci --include=dev
COPY . .
RUN npm run build
# 로그인 없이 가짜 데이터만 보여주는 뷰어(데모) 빌드 - 실제 빌드(dist)와는 완전히 분리된 산출물(dist-demo)
RUN npm run build:demo

# 2) 실행 이미지: Node 서버(/api + 정적 파일)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000
COPY package.json package-lock.json ./
COPY client/package.json client/
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY functions functions
COPY shared shared
COPY server server
COPY --from=build /app/client/dist client/dist
COPY --from=build /app/client/dist-demo client/dist-demo
USER node
EXPOSE 3000
# 앱은 IPv4/IPv6 모두 듣지만, 점검은 IPv4 주소로 명시한다(alpine 의 localhost 는 ::1 을 먼저 시도)
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/index.mjs"]
