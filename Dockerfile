# syntax=docker/dockerfile:1
# Two images come out of this file:
#   docker build --target app .      the web app
#   docker build --target migrate .  database migrations, then the seed
# No secret and no database is needed to build. The fonts are downloaded, so it needs the internet.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
# .dockerignore decides what "." holds.
COPY . .
RUN npm run build && npm run build:release

# Files stay owned by root in both images: the user "node" can read them, not change them.
FROM node:24-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    REQUIRE_PRODUCTION_ENV=1 \
    DATABASE_CA_FILE=/app/certs/rds-global-bundle.pem \
    HOSTNAME=0.0.0.0 \
    PORT=3000
COPY deploy/certs/rds-global-bundle.pem ./certs/
COPY --from=build /app/.next/standalone/ ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health', { signal: AbortSignal.timeout(8000) }).then((res) => process.exit(res.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
# Last, so that a new commit reuses the layers above. deploy.sh reads the revision label.
ARG GIT_COMMIT=unknown
LABEL org.opencontainers.image.source="https://github.com/Krish-0210/twiggy-genie" \
      org.opencontainers.image.revision="$GIT_COMMIT"

# release.cjs is one bundled file, so this image has no node_modules.
FROM node:24-bookworm-slim AS migrate
WORKDIR /app
ENV NODE_ENV=production \
    DATABASE_CA_FILE=/app/certs/rds-global-bundle.pem
COPY deploy/certs/rds-global-bundle.pem ./certs/
COPY drizzle ./drizzle
COPY data/dishes.json data/restaurants.json ./data/
COPY --from=build /app/out/release.cjs ./
USER node
CMD ["node", "release.cjs"]
ARG GIT_COMMIT=unknown
LABEL org.opencontainers.image.source="https://github.com/Krish-0210/twiggy-genie" \
      org.opencontainers.image.revision="$GIT_COMMIT"
