#!/usr/bin/env bash
# Roda todas as suítes: Python (consumer + publisher), dashboard (Node) e mobile (Jest).
#   ./scripts/test-all.sh               só testes unitários
#   ./scripts/test-all.sh --integracao  também os de integração (exige Docker)
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -x .venv/bin/pytest ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements-dev.txt
fi
[ -d apps/dashboard/node_modules ] || (cd apps/dashboard && npm install --silent)
[ -d apps/mobile/node_modules ] || (cd apps/mobile && npm install --silent --legacy-peer-deps)

echo "== consumer + publisher (pytest) =="; .venv/bin/pytest
echo "== dashboard (node:test + jsdom) ==";   (cd apps/dashboard && npm test --silent)
echo "== mobile (jest-expo) ==";              (cd apps/mobile && npx jest)

if [ "${1:-}" = "--integracao" ]; then
  echo "== integração (Docker: Mosquitto + TimescaleDB) =="
  .venv/bin/pytest -m integracao -v -rxs
fi
