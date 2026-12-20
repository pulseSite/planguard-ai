# One service: API + daily scan worker + the built <planguard-app> element.
FROM node:22-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci -w web --include-workspace-root=false
COPY web web
RUN npm run build -w web

FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev -w server --include-workspace-root=false
COPY server server
COPY db db
COPY --from=web /app/web/dist/element web/dist/element
ENV NODE_ENV=production PORT=8787
EXPOSE 8787
USER node
CMD ["node_modules/.bin/tsx", "server/src/api/main.ts"]
