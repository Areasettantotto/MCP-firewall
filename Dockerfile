ARG NODE_BASE=node:22-bookworm-slim
FROM ${NODE_BASE} AS build
WORKDIR /app
COPY package*.json ./
COPY packages/agent-bridge/package.json packages/agent-bridge/
COPY packages/mock-server/package.json packages/mock-server/
COPY packages/proxy/package.json packages/proxy/
COPY apps/dashboard/package.json apps/dashboard/
RUN npm ci --workspace packages/mock-server --workspace packages/proxy --include-workspace-root
COPY packages packages
RUN npm run build:proxy && npm prune --omit=dev --workspace packages/mock-server --workspace packages/proxy

FROM ${NODE_BASE}
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages packages
USER node
EXPOSE 3001
CMD ["node", "packages/proxy/dist/index.js"]
