#!/usr/bin/env bash
# Logical Postgres backup for the linked Supabase project (Step 12 Hardening).
# Saves schema (including roles/extensions/RLS) and data into .backups/<timestamp>/
# alongside SHA-256 checksums. Requires `npx supabase login` + `npx supabase link`.
set -euo pipefail

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR=".backups/${STAMP}"
mkdir -p "${OUT_DIR}"

echo "Creating schema dump -> ${OUT_DIR}/schema.sql"
npx supabase db dump --remote -f "${OUT_DIR}/schema.sql"

echo "Creating data-only dump -> ${OUT_DIR}/data.sql"
npx supabase db dump --remote --data-only --use-copy -f "${OUT_DIR}/data.sql"

if [ ! -s "${OUT_DIR}/schema.sql" ] || [ ! -s "${OUT_DIR}/data.sql" ]; then
  echo "ERROR: Backup produced an empty dump file." >&2
  exit 1
fi

(cd "${OUT_DIR}" && shasum -a 256 schema.sql data.sql > SHA256SUMS)
echo "Backup verified in ${OUT_DIR}:"
cat "${OUT_DIR}/SHA256SUMS"
