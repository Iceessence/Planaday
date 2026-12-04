# Dayplana Edition 2 — Multi-Stage Self-Hosted Sync Container
# Serves the Offline-First PWA + SQLite Delta Sync API + Blob Storage + Recipe Proxy
FROM node:24.23.0-alpine3.24@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

# The revision changes with every commit. Declared after the dependency install so that layer stays reusable.
ARG PLANADAY_BUILD_REVISION
ENV VITE_PLANADAY_BUILD_REVISION=$PLANADAY_BUILD_REVISION

COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY server ./server

RUN npm run build

FROM node:24.23.0-alpine3.24@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

ARG PLANADAY_BUILD_REVISION
ENV PLANADAY_BUILD_REVISION=$PLANADAY_BUILD_REVISION

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

RUN mkdir -p /data/blobs && chown -R node:node /data /app && chmod -R a+rX /app && chmod 777 /data /data/blobs
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(async r=>process.exit(r.ok&&(await r.json()).ready?0:1)).catch(()=>process.exit(1))"

USER node
CMD ["node", "dist-server/index.js"]
