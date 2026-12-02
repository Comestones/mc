#!/bin/sh
set -eu
mc alias set storage http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mc mb --ignore-existing storage/mc-attachments
mc anonymous set none storage/mc-attachments
mc admin policy create storage mc-attachments /etc/minio/attachment-policy.json
mc admin user add storage "$MC_S3_ACCESS_KEY_ID" "$MC_S3_SECRET_ACCESS_KEY" >/dev/null
if ! mc admin user info --json storage "$MC_S3_ACCESS_KEY_ID" |
    jq -er '(.policyName // "") | split(",") | index("mc-attachments") != null' >/dev/null; then
    mc admin policy attach storage mc-attachments --user "$MC_S3_ACCESS_KEY_ID"
fi
