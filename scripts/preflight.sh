#!/usr/bin/env bash
# Checks this machine before running the gateway. Changes nothing.
set -uo pipefail
cd "$(dirname "$0")/.."
bad=0
ok()   { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; bad=1; }
warn() { echo "WARN  $1"; }

node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' && ok "Node $(node -v)" || fail "Node 22 or later is required"
node -e 'const [a,b,c]=process.versions.node.split(".").map(Number), n=b*1000+c;
  process.exit((a===22&&n>=23004)||(a===24&&n>=22001)||(a===26&&n>=12001)||a>26 ? 0 : 1)' \
  || warn "MCP Inspector 2.20 needs Node 24.22.1 or later on the 24 line (the gateway itself is fine)"
[[ -d node_modules ]] && ok "dependencies installed" || fail "run: npm install"
if [[ -f .env ]]; then
  ok ".env exists"
  [[ "$(stat -f %Lp .env 2>/dev/null || stat -c %a .env)" == 600 ]] && ok ".env is private" || fail "run: chmod 600 .env"
  url="$(sed -n 's/^IIQ_BASE_URL=//p' .env)"
  port="$(sed -n 's/^GATEWAY_PORT=//p' .env)"; port="${port:-8090}"
  code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$url/scim/v2/Users")"
  [[ "$code" == 401 ]] && ok "IIQ SCIM answers and requires a login" || fail "IIQ SCIM at $url returned HTTP $code (expected 401)"
  if curl -s -m 3 "http://127.0.0.1:$port/healthz" | grep -q '"ok"'; then ok "gateway already running on $port"
  elif lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then fail "port $port is used by another program"
  else ok "port $port is free"; fi
else
  fail "copy .env.example to .env, or run scripts/setup-iiq.sh"
fi
exit $bad
