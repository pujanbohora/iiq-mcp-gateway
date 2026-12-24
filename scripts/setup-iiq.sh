#!/usr/bin/env bash
# Creates a read-only service account in IIQ and saves its password in .env.broker:
#   default        svc_mcp_gateway, with its SCIM capability
#   --diagnostics  svc_mcp_diag, whose capability comes from the Agent Diagnostics plugin (install that first)
# Changes IIQ only through the iiq console. Back up first; see README.
# Usage: IIQ_HOME=/path/to/webapps/identityiq scripts/setup-iiq.sh [--diagnostics] [--reset-password]
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${IIQ_HOME:?Set IIQ_HOME to your webapps/identityiq folder}"

ACCOUNT=svc_mcp_gateway; PREFIX=IIQ_BASIC; RESET=
for arg in "$@"; do
  case "$arg" in
    --diagnostics) ACCOUNT=svc_mcp_diag; PREFIX=IIQ_DIAG ;;
    --reset-password) RESET=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done
cd "$IIQ_HOME/WEB-INF/bin"
console() { printf '%b' "$1" | ./iiq console 2>&1 | grep -vE '^\s*$|Setting iiq.hostname'; }

FOUND="$(console "get Identity $ACCOUNT\nget Capability \"MCP Diagnostics Read Only\"\nquit\n")"
if [[ -z "$RESET" ]] && grep -q '<Identity ' <<< "$FOUND"; then
  echo "$ACCOUNT already exists; nothing changed." >&2; exit 0
fi
IMPORTS="import $ROOT/iiq-objects/capability-mcp-readonly.xml\n"
if [[ "$ACCOUNT" == svc_mcp_diag ]]; then
  grep -q '<Capability ' <<< "$FOUND" || { echo "Install the Agent Diagnostics plugin first." >&2; exit 1; }
  IMPORTS=
fi

[[ -f "$ROOT/.env.broker" ]] || cp "$ROOT/.env.broker.example" "$ROOT/.env.broker"
chmod 600 "$ROOT/.env.broker"
PW="$(openssl rand -hex 16)"
# The console wraps long ciphertext onto a second line, so join lines before extracting it.
ENC="$(console "encrypt $PW\nquit\n" | tr -d '\r\n' | grep -oE '[0-9]+:ACP:[A-Za-z0-9+/=]+' | head -1)"
[[ -n "$ENC" ]] || { echo "Could not encrypt the password" >&2; exit 1; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
sed "s|__ENC_PW__|$ENC|" "$ROOT/iiq-objects/identity-${ACCOUNT//_/-}.template.xml" > "$TMP/identity.xml"
RESULT="$(console "${IMPORTS}import $TMP/identity.xml\nget Identity $ACCOUNT\nquit\n")"
if grep -qiE 'exception|unknown object' <<< "$RESULT" || ! grep -q '<Identity ' <<< "$RESULT"; then
  echo "IIQ did not import $ACCOUNT; .env.broker was not changed:" >&2
  grep -iE 'exception|unknown object' <<< "$RESULT" | head -3 >&2
  exit 1
fi

{ grep -vE "^${PREFIX}_(USER|PASSWORD)=" "$ROOT/.env.broker"; echo "${PREFIX}_USER=$ACCOUNT"; echo "${PREFIX}_PASSWORD=$PW"; } > "$TMP/env"
cat "$TMP/env" > "$ROOT/.env.broker"
echo "Done: $ACCOUNT. Password saved in .env.broker (not shown)."
