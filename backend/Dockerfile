# The Khoom API. Build from the repo root:
#   docker build -f backend/Dockerfile .
#
# The backend imports @khoom/off-chain's dist/, which bundles the blueprint that
# `aiken build` writes, so the build stage compiles the validators first.
# Runtime variables: DATABASE_URL, DEMETER_API_KEY, CORS_ORIGINS (the dApp's
# origin), CARDANO_NETWORK (preprod, also in the committed root .env).

FROM node:22-bookworm-slim AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libssl3 \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g @aiken-lang/aikup && aikup install v1.1.24
ENV PATH="/root/.aiken/bin:${PATH}"

WORKDIR /app
# Manifests first, so the dependency layer is reused until they change.
COPY package.json package-lock.json ./
COPY model/package.json model/
COPY off-chain/package.json off-chain/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --no-fund --no-audit

COPY . .
RUN cd on-chain && aiken build && mkdir -p ../blueprint && cp plutus.json ../blueprint/plutus.json
RUN npm run build -w off-chain

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json /app/.env ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/model model
COPY --from=build /app/off-chain off-chain
COPY --from=build /app/backend backend

WORKDIR /app/backend
ENV PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Applies the migrations, then listens on 0.0.0.0:$PORT.
CMD ["npm", "run", "start"]
