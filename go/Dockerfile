# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /notification ./cmd/notification

# The binary carries its migrations and templates, so the final image needs
# nothing else.
FROM alpine:3.22
RUN adduser -D -u 10001 app
COPY --from=build /notification /usr/local/bin/notification
USER app
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -qO- "http://localhost:${PORT:-3000}/health" >/dev/null || exit 1

ENTRYPOINT ["notification"]
