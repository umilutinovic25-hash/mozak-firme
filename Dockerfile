# Mozak firme: API + web UI. Build with scripts/build_image.sh (stages DocuMind next to this repo):
#   DOCUMIND=../documind scripts/build_image.sh
FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DOCUMIND_PATH=/opt/documind MOZAK_DATA=/data
COPY documind/app /opt/documind/app
COPY requirements.txt .
# ocrmac is macOS-only (skipped by its marker); scanned PDFs need OCR on the host or a text PDF
RUN pip install --no-cache-dir -r requirements.txt
COPY brain brain
COPY web web
COPY eval eval
COPY scripts scripts
COPY corpus /app/corpus-demo
RUN useradd --uid 10001 --create-home mozak && mkdir -p /data /app/corpus && chown -R mozak /data /app/corpus
USER mozak
EXPOSE 8010
# corpus: mount the client's corpus at /app/corpus (falls back to the demo company)
CMD ["sh", "-c", "[ -n \"$(ls -A /app/corpus)\" ] || cp -r /app/corpus-demo/. /app/corpus; MOZAK_CORPUS=/app/corpus exec uvicorn brain.api:app --host 0.0.0.0 --port 8010"]
