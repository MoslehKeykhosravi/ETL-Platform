# Multi-stage production Dockerfile for Meridian Next.js Control Plane.
# Build from the repository root context: docker build -f apps/web/Dockerfile .

FROM node:22.14.0-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci

FROM deps AS builder
COPY tsconfig.json ./
COPY src/db ./src/db
COPY src/shared ./src/shared
COPY src/server/domain ./src/server/domain
COPY apps/web ./apps/web
ENV NODE_ENV=production
RUN npm --workspace @meridian/web run build

FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/apps/web ./apps/web
COPY --chown=nextjs:nodejs drizzle ./drizzle
COPY --chown=nextjs:nodejs scripts ./scripts

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/web/scripts/dev-launcher.mjs", "start", "--port", "3000", "--host", "0.0.0.0"]
