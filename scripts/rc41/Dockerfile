ARG BASE=node@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
FROM ${BASE}
WORKDIR /opt/filesystem
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && node -e "require('node:assert').equal(require('./node_modules/@modelcontextprotocol/server-filesystem/package.json').version,'2.6.0')"
USER 1000:1000
ENTRYPOINT ["node","/opt/filesystem/node_modules/@modelcontextprotocol/server-filesystem/dist/index.js","--read-only","/data"]
