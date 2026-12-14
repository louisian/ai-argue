FROM node:22-slim
WORKDIR /srv
RUN npm install -g pnpm@10.18.3
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY apps/gateway apps/gateway
COPY apps/worker apps/worker
COPY packages packages
EXPOSE 8787
CMD ["pnpm","exec","tsx","apps/gateway/index.ts"]
