#!/usr/bin/env bash
# Run Drizzle migrations against ONE named Neon branch, refusing anything else.
# Usage: scripts/db-migrate-branch.sh <endpoint-id> <expected-branch-id>
# The endpoint's host replaces the host in .env's DATABASE_URL (same role/password),
# using the direct (non-pooled) host. Credentials are never printed.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; cd "$ROOT"
EP="${1:?endpoint id, e.g. ep-small-rain-ah1zmg7a}"; EXPECT="${2:?expected branch id, e.g. br-silent-haze-ah26c04q}"
base=$(grep -E '^DATABASE_URL=' .env | tail -1 | cut -d= -f2- | sed -E 's/^["'\'']//; s/["'\'']$//')
url=$(printf '%s' "$base" | sed -E "s#@ep-[a-z0-9-]+(-pooler)?\.#@${EP}.#")
actual=$(cd api && DATABASE_URL="$url" node --input-type=module -e '
import postgres from "postgres";
const sql = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 20 });
const [r] = await sql`select current_setting(${"neon.branch_id"}, true) as b`; console.log(r.b); await sql.end();')
if [ "$actual" != "$EXPECT" ]; then echo "REFUSING: connected to branch '$actual', expected '$EXPECT'"; exit 1; fi
echo "✓ connected to $actual — running drizzle-kit migrate"
DATABASE_URL="$url" npx drizzle-kit migrate
