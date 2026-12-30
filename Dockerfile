FROM oven/bun:1.3.14 AS bun
FROM node:22.23.2-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /srv
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN bun install --frozen-lockfile && bun run build
USER node

FROM build AS studio
CMD ["node","apps/studio/node_modules/next/dist/bin/next","start","apps/studio","-H","0.0.0.0","-p","3000"]

FROM build AS gateway
CMD ["bun","apps/gateway/dist/index.js"]

FROM build AS runner
CMD ["bun","apps/runner/dist/index.js"]

FROM build AS intake
ENV CASEY_CONTAINER_INTAKE=1
CMD ["bun","apps/intake/dist/index.js"]
