FROM node:26-alpine

WORKDIR /app

# 1. Copy package files first so Docker caches installed dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# 2. Copy application source code
COPY src ./src

EXPOSE 4002

CMD ["node", "src/server.js"]
