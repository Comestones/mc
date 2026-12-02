FROM golang:1.25-bookworm AS build
ENV CGO_ENABLED=0 GOFLAGS=-p=2
ARG GOPROXY=https://proxy.golang.org,direct
# Canonical Go module versions for MinIO's 2025-10-15 server and 2025-08-13 client releases.
ARG MINIO_VERSION=v0.0.0-20251015172955-9e49d5e7a648
ARG MC_VERSION=v0.0.0-20250813083541-7394ce0dd2a8
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go mod download "github.com/minio/minio@$MINIO_VERSION" && \
    cd "/go/pkg/mod/github.com/minio/minio@$MINIO_VERSION" && \
    go build -mod=readonly -trimpath -o /go/bin/minio .
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go mod download "github.com/minio/mc@$MC_VERSION" && \
    cd "/go/pkg/mod/github.com/minio/mc@$MC_VERSION" && \
    go build -mod=readonly -trimpath -o /go/bin/mc .

FROM alpine:3.23
RUN apk add --no-cache ca-certificates jq && addgroup -g 10001 minio && adduser -D -u 10001 -G minio minio && mkdir /data && chown minio:minio /data
COPY --from=build /go/bin/minio /go/bin/mc /usr/local/bin/
COPY init-bucket.sh /usr/local/bin/init-bucket
COPY attachment-policy.json /etc/minio/attachment-policy.json
USER minio
ENTRYPOINT ["minio"]
CMD ["server", "/data"]
