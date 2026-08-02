# ============================================================
# Stage 1: Build
# ============================================================
FROM node:22-alpine AS builder

WORKDIR /build

COPY package.json tsconfig.json ./
RUN npm ci

COPY agent/ ./agent/
RUN npx tsc && cp -r agent/skills dist/skills

# ============================================================
# Stage 2: Runtime (minimal)
# ============================================================
FROM alpine:3.20

RUN apk add --no-cache \
    nodejs \
    npm \
    lynis \
    openssl \
    jq \
    curl \
    util-linux \
    procps \
    && addgroup -S guardian && adduser -S guardian -G guardian

WORKDIR /app

COPY --from=builder /build/dist ./dist
COPY --from=builder /build/node_modules ./node_modules
COPY --from=builder /build/package.json ./

ENV NODE_ENV=production
ENV APP_MODE=readonly

USER guardian

CMD ["node", "dist/agent/index.js"]
