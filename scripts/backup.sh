#!/bin/sh
# Bekap podataka Mozga firme: baza (pitanja, dnevnik pristupa, potvrde, razgovori) i korpus.
#   sh scripts/backup.sh [odredište]        (podrazumevano backup/)
#   Docker: docker compose exec -T mozak sh scripts/backup.sh /data/backup
# Baza se kopira kroz SQLite online backup, pa je bezbedno pokretati dok aplikacija radi.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DATA=${MOZAK_DATA:-$ROOT/data}
CORPUS=${MOZAK_CORPUS:-$ROOT/corpus}
OUT=${1:-$ROOT/backup}
STAMP=$(date +%Y-%m-%d_%H%M)
[ -f "$DATA/mozak.db" ] || { echo "nema baze $DATA/mozak.db (Docker: docker compose exec -T mozak sh scripts/backup.sh /data/backup)" >&2; exit 1; }
mkdir -p "$OUT"
PY=${PYTHON:-$ROOT/.venv/bin/python}; [ -x "$PY" ] || PY=python3
"$PY" -c "import sys; sys.path.insert(0, '$ROOT'); from brain.db import backup; backup(sys.argv[1], sys.argv[2])" \
  "$DATA/mozak.db" "$OUT/mozak-$STAMP.db"
tar -czf "$OUT/korpus-$STAMP.tar.gz" -C "$(dirname "$CORPUS")" "$(basename "$CORPUS")"
ls -1t "$OUT"/mozak-*.db "$OUT"/korpus-*.tar.gz 2>/dev/null | tail -n +29 | xargs rm -f   # keep the last 14 of each
echo "bekap: $OUT/mozak-$STAMP.db + korpus-$STAMP.tar.gz"
