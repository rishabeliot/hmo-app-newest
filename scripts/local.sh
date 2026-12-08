#!/usr/bin/env bash
# Start the full local stack (Redis + Express API :4000 + Next.js :3000) in one terminal.
# Usage: npm run local   (or the `s.local` shell alias)
# Ctrl+C stops both servers.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

API_PORT=4000
WEB_PORT=3000
PROD_BRANCH="br-misty-silence-aht8lejj"
DEV_BRANCH="br-divine-wind-ahmrj9u4"

red()    { printf '\033[31m%s\033[0m\n' "$*"; }
green()  { printf '\033[32m%s\033[0m\n' "$*"; }
yellow() { printf '\033[33m%s\033[0m\n' "$*"; }
bold()   { printf '\033[1m%s\033[0m\n' "$*"; }
step()   { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
fail()   { red "✗ $*"; exit 1; }

# ── 1. Stop leftover servers from this repo and free the ports ───────────────
step "Stopping old servers"
stopped=0
# Watchers first (tsx watch / next dev from THIS repo), so they don't respawn their servers
for pattern in "$ROOT/node_modules/.bin/tsx watch" "$ROOT/node_modules/.bin/next dev"; do
  for pid in $(pgrep -f "$pattern" 2>/dev/null); do
    kill "$pid" 2>/dev/null && stopped=$((stopped + 1))
  done
done
for port in $API_PORT $WEB_PORT; do
  for pid in $(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null); do
    yellow "  port $port in use by: $(ps -o command= -p "$pid" | cut -c1-90)"
    kill "$pid" 2>/dev/null && stopped=$((stopped + 1))
  done
done
# Give them a moment, then force anything still holding the ports
for _ in 1 2 3 4 5 6; do
  lsof -tiTCP:$API_PORT -sTCP:LISTEN >/dev/null 2>&1 || lsof -tiTCP:$WEB_PORT -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.5
done
for port in $API_PORT $WEB_PORT; do
  pids=$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null)
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null
done
rm -f "$ROOT/.next/dev/lock"
[ "$stopped" -gt 0 ] && green "✓ stopped $stopped old process(es)" || green "✓ nothing running"

# ── 2. Dependencies ──────────────────────────────────────────────────────────
step "Dependencies"
if [ ! -d node_modules ] || [ ! -d node_modules/tsx ]; then
  yellow "  node_modules missing — running npm ci"
  npm ci || fail "npm ci failed"
fi
green "✓ node_modules present"

# ── 3. Redis ─────────────────────────────────────────────────────────────────
step "Redis"
if ! redis-cli ping >/dev/null 2>&1; then
  yellow "  not running — starting with brew services"
  brew services start redis >/dev/null 2>&1 || fail "could not start Redis (is it installed? brew install redis)"
  for _ in $(seq 1 10); do redis-cli ping >/dev/null 2>&1 && break; sleep 0.5; done
  redis-cli ping >/dev/null 2>&1 || fail "Redis did not start"
fi
green "✓ Redis responding"

# ── 4. .env checks (values are never printed) ────────────────────────────────
step ".env"
[ -f .env ] || fail ".env missing at repo root (copy .env.example and fill it in)"
envval() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -E 's/^["'\'']//; s/["'\'']$//'; }
problems=0
for var in DATABASE_URL JWT_SECRET QR_HMAC_SECRET RESEND_API_KEY EMAIL_FROM; do
  if [ -z "$(envval "$var")" ]; then red "  ✗ $var is empty"; problems=1; fi
done
resend_key="$(envval RESEND_API_KEY)"
if [ -n "$resend_key" ] && [[ "$resend_key" != re_* ]]; then
  red "  ✗ RESEND_API_KEY doesn't start with re_ — looks like a placeholder; login emails will fail"
  problems=1
fi
if [ "$(envval EMAIL_FROM)" = "onboarding@resend.dev" ]; then
  yellow "  ! EMAIL_FROM is onboarding@resend.dev — OTPs only reach the Resend account owner"
fi
if [ -z "$(envval RAZORPAY_KEY_ID)" ] || [ -z "$(envval RAZORPAY_KEY_SECRET)" ]; then
  yellow "  ! RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not set — checkout can't take payments (use test keys locally)"
fi
if [ -z "$(envval CLOUDINARY_CLOUD_NAME)" ] || [ -z "$(envval CLOUDINARY_API_KEY)" ] || [ -z "$(envval CLOUDINARY_API_SECRET)" ]; then
  yellow "  ! CLOUDINARY_* not set — admin image uploads (posters) won't work"
fi
[ "$problems" -eq 0 ] && green "✓ required variables set" || fail "fix .env and run again"

# ── 5. Which database? ───────────────────────────────────────────────────────
step "Database"
branch=$(cd api && node --env-file=../.env --input-type=module -e '
import postgres from "postgres";
const sql = postgres(process.env.DATABASE_URL, { max: 1, connect_timeout: 15 });
try {
  await sql.begin("read only", async (tx) => {
    const [r] = await tx`select current_setting(${"neon.branch_id"}, true) as b`;
    console.log(r.b ?? "unknown");
  });
} catch (e) { console.log("ERROR " + e.message); }
await sql.end();' 2>/dev/null | tail -1)

case "$branch" in
  "$PROD_BRANCH")
    printf '\033[41;97;1m  PRODUCTION DATABASE  \033[0m\n'
    red "  Logins, allowlist rows and tickets you create locally are REAL."
    red "  Do NOT use the checkout \"dev bypass\" button — it issues real free tickets."
    ;;
  "$DEV_BRANCH") green "✓ utkarsh-dev ($DEV_BRANCH)" ;;
  "br-odd-snow-ah4ntlhg") green "✓ merge-test-3 (migrated copy of production, for admin-merge work)" ;;
  ERROR*|"")    fail "could not reach the database: ${branch#ERROR }" ;;
  *)            yellow "  ! unknown branch: $branch" ;;
esac

# ── 6. Start both servers ────────────────────────────────────────────────────
step "Starting servers"
cleanup() {
  trap - INT TERM EXIT
  printf '\n'; bold "Stopping servers…"
  kill 0 2>/dev/null
  wait 2>/dev/null
  green "✓ stopped"
}
trap cleanup INT TERM EXIT

prefix() { # prefix each line of output with a coloured tag
  local tag="$1" color="$2"
  while IFS= read -r line; do printf '\033[%sm[%s]\033[0m %s\n' "$color" "$tag" "$line"; done
}

(npm run api:dev 2>&1 | prefix api 36) &
(npm run dev 2>&1 | prefix web 35) &

wait_for() { # url, label, seconds
  for _ in $(seq 1 "$3"); do
    curl -s -o /dev/null -m 2 "$1" && return 0
    sleep 1
  done
  return 1
}

if wait_for "http://localhost:$API_PORT/health" "API" 60; then
  api_ok=1
else
  api_ok=0
fi
if wait_for "http://localhost:$WEB_PORT" "web" 90; then
  web_ok=1
else
  web_ok=0
fi

printf '\n'
[ "$api_ok" -eq 1 ] && green "✓ API      http://localhost:$API_PORT" || red "✗ API did not come up — see [api] logs above"
[ "$web_ok" -eq 1 ] && green "✓ Web app  http://localhost:$WEB_PORT" || red "✗ Web app did not come up — see [web] logs above"
lan_ip=$(ipconfig getifaddr en0 2>/dev/null)
[ -n "$lan_ip" ] && printf '  Phone (same Wi-Fi): http://%s:%s\n' "$lan_ip" "$WEB_PORT"
bold "Ctrl+C stops everything."

wait
