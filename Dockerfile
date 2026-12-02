# Build stage ---------------------------------------------------------------
# `prisma generate` must run before `nest build`, because the generated client
# is imported by the TypeScript sources.
FROM node:22-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY prisma ./prisma
RUN npm ci

COPY . .
RUN npx prisma generate && npm run build

# Runtime stage -------------------------------------------------------------
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Production dependencies only; the Prisma CLI stays available so the release
# command can apply migrations at boot (`prisma migrate deploy`).
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npx prisma generate && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Uploaded gear images live here; mount a volume to keep them across deploys.
RUN mkdir -p /app/uploads
VOLUME ["/app/uploads"]

EXPOSE 8000

# Migrations run first so a fresh database is always usable, then the server
# starts. Both are idempotent.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]
