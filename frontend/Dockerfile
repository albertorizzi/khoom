# The Khoom dApp, as Next.js standalone output. Build from the repo root:
#   docker build -f frontend/Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://<api> .
#
# NEXT_PUBLIC_* values are inlined into the browser bundle by `next build`, so
# they are build arguments: changing the API's URL means rebuilding the image.

FROM node:22-bookworm-slim AS build
WORKDIR /app
# Manifests first, so the dependency layer is reused until they change.
COPY package.json package-lock.json ./
COPY model/package.json model/
COPY off-chain/package.json off-chain/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --no-fund --no-audit

COPY . .
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_CARDANO_NETWORK=preprod
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
  NEXT_PUBLIC_CARDANO_NETWORK=${NEXT_PUBLIC_CARDANO_NETWORK} \
  NEXT_TELEMETRY_DISABLED=1
RUN test -n "$NEXT_PUBLIC_API_URL" || { echo "Set the build argument NEXT_PUBLIC_API_URL" >&2; exit 1; }
RUN npm run build -w frontend

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
  NEXT_TELEMETRY_DISABLED=1 \
  PORT=3000 \
  HOSTNAME=0.0.0.0
WORKDIR /app
# The tracing root is the repo root (next.config.ts), so the server sits in
# standalone/frontend/. Static assets and public/ are not traced: copy them next to it.
COPY --from=build /app/frontend/.next/standalone ./
COPY --from=build /app/frontend/.next/static frontend/.next/static
COPY --from=build /app/frontend/public frontend/public

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "frontend/server.js"]
