FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate
WORKDIR /app
RUN addgroup -S tape && adduser -S tape -G tape

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY registry/package.json registry/
COPY packages/engine/package.json packages/engine/
COPY apps/telegram/package.json apps/telegram/
COPY apps/x/package.json apps/x/
COPY apps/runner/package.json apps/runner/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build
RUN mkdir -p /data && chown tape:tape /data
USER tape
ENV DATA_DIR=/data
CMD ["node", "apps/runner/dist/main.js"]
