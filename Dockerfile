FROM node:22-bookworm-slim

WORKDIR /app

# 依赖层单独缓存：源码改动不触发 npm ci 重装
COPY package.json package-lock.json ./
RUN npm config set registry https://registry.npmmirror.com && npm ci

# 不 COPY .env：CI checkout 里没有它，运行时环境由 compose 注入
COPY tsconfig.json prisma7.config.ts ./
COPY src ./src
COPY prisma ./prisma

# Prisma client 是生成产物（.gitignore），构建前必须先 generate
RUN npx prisma generate && npm run build

EXPOSE 3000
CMD ["node", "dist/index.js", "serve"]
