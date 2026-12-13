#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

FIRMWARE=micropython.bin
URL=https://micropython.org/resources/firmware/ESP32_GENERIC-20260406-v1.28.0.bin
PORTA=rfc2217://localhost:4000

if [ ! -f "$FIRMWARE" ]; then
  echo "Baixando o firmware do MicroPython ($URL)..."
  curl -fL -o "$FIRMWARE" "$URL"
  echo "Firmware salvo em apps/publisher/$FIRMWARE. Inicie (ou reinicie) a simulação no VS Code e rode este script de novo."
  exit 0
fi

if [ -x ../../.venv/bin/mpremote ]; then
  MPREMOTE=../../.venv/bin/mpremote
elif command -v mpremote >/dev/null; then
  MPREMOTE=mpremote
else
  echo "mpremote não encontrado. Instale com: ../../.venv/bin/pip install mpremote" >&2
  exit 1
fi

"$MPREMOTE" connect "port:$PORTA" cp sensores.py evento.py : + run main.py
