# Built from the repository root: docker build -f gateway/Dockerfile .
# The frontend imports db/queries/manifest.json, so the build context is the whole repository.
FROM node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
COPY db/queries/manifest.json ../db/queries/manifest.json
COPY loadtest/k6/data/full-seed.json ../loadtest/k6/data/full-seed.json
RUN npm run build

FROM golang:1.27-alpine AS gateway
WORKDIR /src
COPY gateway/go.mod ./
COPY gateway/*.go ./
RUN CGO_ENABLED=0 go build -o /gateway .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=gateway /gateway /gateway
COPY --from=web /src/web/dist /web
COPY web/src/features/monitoring/dashboards.json /registry/dashboards.json
ENV GATEWAY_WEB_DIR=/web GATEWAY_MONITORING_REGISTRY=/registry/dashboards.json
ENTRYPOINT ["/gateway"]
