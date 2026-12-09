# Mozak firme: API + web UI. Build with scripts/build_image.sh (stages DocuMind next to this repo):
#   DOCUMIND=../documind scripts/build_image.sh
FROM python:3.12-slim AS builder
COPY requirements.txt .
# ocrmac is macOS-only (skipped by its marker); in the container OCR is tesseract (installed below)
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

FROM python:3.12-slim
WORKDIR /app
# OCR for scanned PDFs, photos and multi-page scans: tesseract with Serbian Latin + English, pdftoppm renders PDF pages
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-srp-latn tesseract-ocr-eng poppler-utils \
    && rm -rf /var/lib/apt/lists/*
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DOCUMIND_PATH=/opt/documind MOZAK_DATA=/data OCR_JEZICI=srp_latn+eng
COPY --from=builder /install /usr/local
COPY documind/app /opt/documind/app
COPY brain brain
COPY web web
COPY scripts scripts
COPY corpus /app/corpus-demo
RUN useradd --uid 10001 --create-home mozak && mkdir -p /data /app/corpus && chown -R mozak /data /app/corpus
USER mozak
EXPOSE 8010
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8010/health', timeout=4).status == 200 else 1)"
# one worker: the vector index lives in process memory; SQLite (data/mozak.db) is what lets the bot and MCP
# processes write the same records safely. Scale by a bigger machine, not more workers.
# corpus: mount the client's corpus at /app/corpus (falls back to the demo company)
CMD ["sh", "-c", "[ -n \"$(ls -A /app/corpus)\" ] || cp -r /app/corpus-demo/. /app/corpus; MOZAK_CORPUS=/app/corpus exec uvicorn brain.api:app --host 0.0.0.0 --port 8010 --workers 1"]
