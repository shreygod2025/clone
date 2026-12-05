#!/usr/bin/env bash
set -euo pipefail

# Usage: ./scripts/upload_brochures_to_lightsail.sh <LIGHTSAIL_HOST> <PATH_TO_PEM> [USER]
HOST="${1:?Usage: $0 <LIGHTSAIL_HOST> <PATH_TO_PEM> [USER]}"
KEY="${2:?Usage: $0 <LIGHTSAIL_HOST> <PATH_TO_PEM> [USER]}"
USER="${3:-ubuntu}"
SOURCE_DIR="${SOURCE_DIR:-$HOME/Desktop/uploads}"
REMOTE_DIR="/home/ubuntu/app/backend/uploads/school_brochures"

if [ ! -d "$SOURCE_DIR" ]; then
  echo "Source folder not found: $SOURCE_DIR" >&2
  exit 1
fi

ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "${USER}@${HOST}" \
  "mkdir -p '${REMOTE_DIR}' '/home/ubuntu/app/backend/uploads/generated_proposals'"

scp -i "$KEY" -o StrictHostKeyChecking=accept-new "${SOURCE_DIR}"/*.pdf "${USER}@${HOST}:${REMOTE_DIR}/"

echo "Uploaded PDFs on AWS Lightsail:"
ssh -i "$KEY" "${USER}@${HOST}" "ls -lh '${REMOTE_DIR}'"
