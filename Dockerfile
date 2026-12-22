FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata fontconfig fonts-noto-cjk fonts-dejavu-core \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/*

FROM base AS builder
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-fund --no-audit
COPY . .
RUN npm run build \
    && npm prune --omit=dev --no-fund --no-audit \
    && rm -rf .next/cache

FROM base AS production
ENV NODE_ENV=production PORT=3000 ORBIT_HOME=/var/lib/orbit ORBIT_LOCAL=0
COPY --from=builder /app/package.json /app/tsconfig.json /app/next.config.mjs ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/data ./data
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/scripts ./scripts
RUN install -d -m 0700 -o node -g node /var/lib/orbit /app/.next/cache
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000", "--keepAliveTimeout", "70000"]
