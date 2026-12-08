#!/bin/sh
# /verify za Mozak firme: pytest (offline). `full` = + eval/run.py protiv živog servera na :8010 (prepisuje eval/rezultat.json).
# Za `full` isti MOZAK_EVAL_KLJUC mora biti u okruženju servera i ove komande.
set -e
cd "$(dirname "$0")/.."
.venv/bin/python -m pytest -q
.venv/bin/python eval/gate.py
if [ "$1" = "full" ]; then
  if ! curl -sf --max-time 5 -o /dev/null http://127.0.0.1:8010/; then
    echo "eval preskočen: server nije na :8010 (ollama serve + pokreni app, vidi README)"; exit 2
  fi
  .venv/bin/python eval/run.py
fi
echo "verify: Mozak firme OK"
