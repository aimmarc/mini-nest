FROM node:22-bookworm-slim

WORKDIR /app

# 依赖层单独缓存：源码改动不触发 npm ci 重装
COPY package.json package-lock.json ./
RUN npm config set registry https://registry.npmmirror.com && npm ci

COPY tsconfig.json prisma7.config.ts .env ./
COPY src ./src
COPY prisma ./prisma

RUN npm run build

EXPOSE 3000
CMD ["node", "dist/index.js", "serve"]
