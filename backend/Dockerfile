# API image. Build from the repository root:
#   docker build -f backend/Dockerfile -t goalflow-api .
# The API is bundled into dist/ (one file), so the final image needs only Node and the migrations.

FROM node:22-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.21.0
COPY . .
RUN pnpm install --frozen-lockfile --filter "@goalflow/api..." \
 && pnpm --filter @goalflow/api build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY --from=build /repo/backend/api/dist ./dist
COPY --from=build /repo/backend/api/migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
