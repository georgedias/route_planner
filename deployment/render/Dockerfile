FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN npm ci --ignore-scripts --include=dev --include=optional
ENV VITE_APP_MODE=hosted VITE_API_BASE_URL=/api/v1
ARG RENDER_GIT_COMMIT
ARG VITE_WEB_ANALYTICS_ENABLED=false
ARG VITE_CLOUDFLARE_ANALYTICS_TOKEN=
ENV VITE_WEB_ANALYTICS_ENABLED=${VITE_WEB_ANALYTICS_ENABLED} VITE_CLOUDFLARE_ANALYTICS_TOKEN=${VITE_CLOUDFLARE_ANALYTICS_TOKEN}
RUN npm run build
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
