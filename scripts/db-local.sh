#!/usr/bin/env bash
# Apply the local Supabase stub + all migrations to $DATABASE_URL (local development / tests only).
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$DIR/db/local/000_supabase_stub.sql"
for f in "$DIR"/db/migrations/*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f"; done
echo "migrations applied"
