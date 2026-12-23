# Multi-stage production Dockerfile for Meridian Python ETL Data Plane.
# Build context: ./etl_engine

FROM python:3.12.8-slim AS builder

ARG ETL_EXTRAS=all-connectors
WORKDIR /build

RUN apt-get update \
  && apt-get install -y --no-install-recommends gcc g++ unixodbc-dev \
  && rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY pyproject.toml ./
COPY app ./app
RUN pip install --no-cache-dir --upgrade pip setuptools wheel \
  && if [ -n "$ETL_EXTRAS" ]; then pip install --no-cache-dir ".[$ETL_EXTRAS]"; else pip install --no-cache-dir .; fi

FROM python:3.12.8-slim AS runner

WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends unixodbc \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data/checkpoints \
  && chown -R nobody:nogroup /data

COPY --from=builder /opt/venv /opt/venv
COPY app ./app

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PARQUET_STORAGE_ROOT=/data \
    ETL_CHECKPOINT_DIR=/data/checkpoints

EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD python -c "import urllib.request, sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=3).status == 200 else 1)"

USER nobody
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]
