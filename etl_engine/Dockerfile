FROM python:3.12-slim

ARG ETL_EXTRAS=all-connectors

WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends unixodbc \
  && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml ./
RUN if [ -n "$ETL_EXTRAS" ]; then pip install --no-cache-dir ".[$ETL_EXTRAS]"; else pip install --no-cache-dir .; fi

COPY app ./app
EXPOSE 8080

USER nobody
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]
