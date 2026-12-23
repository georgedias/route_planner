# Generate the pinned, licensed time-zone polygons from source on a clean build.
# The generator verifies the source archive, license and generated manifest.
FROM node:26-bookworm-slim AS geography
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY scripts/build-geographic-data.py ./scripts/build-geographic-data.py
COPY data/planning-geography/ODbL-1.0 ./data/planning-geography/ODbL-1.0
RUN curl --fail --show-error --silent --location --retry 2 --connect-timeout 20 --max-time 600 \
    --proto '=https' --proto-redir '=https' \
    --output /tmp/timezones.geojson.zip \
    https://github.com/evansiroky/timezone-boundary-builder/releases/download/2026f/timezones.geojson.zip \
    && python3 scripts/build-geographic-data.py /tmp/timezones.geojson.zip \
    && rm /tmp/timezones.geojson.zip

FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY . .
COPY --from=geography /app/apps/web/public/planning-geography ./apps/web/public/planning-geography
RUN npm ci --ignore-scripts --include=dev --include=optional
ENV VITE_APP_MODE=hosted VITE_API_BASE_URL=/api/v1
ARG RENDER_GIT_COMMIT
ARG VITE_WEB_ANALYTICS_ENABLED=false
ARG VITE_CLOUDFLARE_ANALYTICS_TOKEN=
ENV VITE_WEB_ANALYTICS_ENABLED=${VITE_WEB_ANALYTICS_ENABLED} VITE_CLOUDFLARE_ANALYTICS_TOKEN=${VITE_CLOUDFLARE_ANALYTICS_TOKEN}
RUN npm run build \
    && diff -qr apps/web/public/planning-geography apps/web/dist/planning-geography
RUN npm prune --omit=dev --ignore-scripts

FROM node:26-bookworm-slim
ENV NODE_ENV=production ERP_RENDER_HOSTED=true
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/apps/api ./apps/api
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist
COPY --from=build --chown=node:node /app/packages/shared ./packages/shared
USER node
WORKDIR /app/apps/api
EXPOSE 10000
CMD ["node", "dist/main.js"]
