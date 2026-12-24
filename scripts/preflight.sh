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
mode() { stat -f %Lp "$1" 2>/dev/null || stat -c %a "$1"; }
setting() { sed -n "s/^$2=//p" "$1" 2>/dev/null | tail -1; }
for f in .env .env.broker; do
  if [[ ! -f $f ]]; then fail "$f is missing: run scripts/setup-$([[ $f == .env ]] && echo keycloak || echo iiq).sh"
  elif [[ "$(mode $f)" != 600 ]]; then fail "run: chmod 600 $f"
  else ok "$f exists and is private"; fi
done
grep -qE '^IIQ_.*(SECRET|PASSWORD)=.' .env 2>/dev/null && fail ".env holds IIQ credentials: move them to .env.broker" || ok "the gateway holds no IIQ credentials"

url="$(setting .env.broker IIQ_BASE_URL)"
code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$url/scim/v2/Users")"
[[ "$code" == 401 ]] && ok "IIQ SCIM answers and requires a login" || fail "IIQ SCIM at $url returned HTTP $code (expected 401)"
issuer="$(setting .env OIDC_ISSUER)"
curl -sf -m 10 "$issuer/.well-known/openid-configuration" | grep -q '"authorization_response_iss_parameter_supported":true' && ok "Keycloak realm answers" || fail "Keycloak at $issuer does not answer: run scripts/setup-keycloak.sh"

check_port() {
  if curl -s -m 3 "http://127.0.0.1:$2/healthz" | grep -q '"ok"'; then ok "$1 already running on $2"
  elif lsof -nP -iTCP:"$2" -sTCP:LISTEN >/dev/null 2>&1; then fail "port $2 is used by another program"
  else ok "port $2 is free for the $1"; fi
}
p="$(setting .env GATEWAY_PORT)"; check_port gateway "${p:-8090}"
p="$(setting .env.broker BROKER_PORT)"; check_port broker "${p:-8091}"
exit $bad
