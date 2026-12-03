# docker/Dockerfile
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Dev dependencies are needed to build (esbuild bundles the snippet). The postinstall
# snippet build is skipped here and runs as the prebuild step instead.
RUN npm ci --ignore-scripts

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/data
RUN addgroup -S radar && adduser -S radar -G radar && mkdir /data && chown radar:radar /data
COPY --from=build --chown=radar:radar /app/.next/standalone ./
COPY --from=build --chown=radar:radar /app/.next/static ./.next/static
COPY --from=build --chown=radar:radar /app/public ./public
# runMigrations reads migrations from <cwd>/drizzle.
COPY --from=build --chown=radar:radar /app/drizzle ./drizzle
USER radar
EXPOSE 3000
CMD ["node", "server.js"]
