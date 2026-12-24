#!/usr/bin/env bash
# Starts Keycloak with the agentic-iam realm and finishes its setup. Safe to run again.
# Creates .env.keycloak (generated passwords) and puts the gateway's client secret in .env.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

if [[ ! -f .env.keycloak ]]; then
  {
    echo "# Generated for this machine. Never commit."
    echo "KC_BOOTSTRAP_ADMIN_USERNAME=admin"
    for name in KC_BOOTSTRAP_ADMIN_PASSWORD GATEWAY_CLIENT_SECRET ALICE_PASSWORD BOB_PASSWORD CAROL_PASSWORD; do echo "$name=$(openssl rand -hex 20)"; done
  } > .env.keycloak
fi
[[ -f .env ]] || cp .env.example .env
chmod 600 .env .env.keycloak
SECRET="$(sed -n 's/^GATEWAY_CLIENT_SECRET=//p' .env.keycloak)"
NEW="$(grep -v '^GATEWAY_CLIENT_SECRET=' .env; echo "GATEWAY_CLIENT_SECRET=$SECRET")"
printf '%s\n' "$NEW" > .env

docker compose -f docker-compose.keycloak.yml up -d
printf 'Waiting for Keycloak'
for _ in $(seq 1 60); do
  curl -sf -m 2 -o /dev/null http://localhost:8180/realms/agentic-iam && break
  printf .; sleep 1
done
echo
npx tsx --env-file=.env.keycloak scripts/lib/allow-delegation.ts
echo "Test users: alice-analyst, bob-engineer, carol-auditor. Their passwords are in .env.keycloak."
