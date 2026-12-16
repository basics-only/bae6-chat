FROM docker.io/library/node:24-alpine@sha256:622c3b0e8242fe25743fa3f3fcf8bc42470da7a3498d40cb67565acea70951c8 AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/chat/package.json apps/chat/
COPY packages/elements/package.json packages/elements/
COPY packages/protocol/package.json packages/protocol/
COPY packages/server/package.json packages/server/
RUN pnpm install --frozen-lockfile --prod --filter @bae6-chat/app...

FROM docker.io/library/node:24-alpine@sha256:622c3b0e8242fe25743fa3f3fcf8bc42470da7a3498d40cb67565acea70951c8
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/ ./
COPY apps/chat/ apps/chat/
COPY packages/elements/src/ packages/elements/src/
COPY packages/protocol/src/ packages/protocol/src/
COPY packages/server/src/ packages/server/src/
USER node
EXPOSE 8300
CMD ["node", "apps/chat/src/main.ts"]
