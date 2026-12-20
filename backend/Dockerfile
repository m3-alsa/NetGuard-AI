# Reuse the exact server major version and its client libraries offline.
FROM postgres:18@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328 AS clients
RUN set -eu; mkdir -p /clients/lib; \
    for client in pg_dump pg_restore; do \
      bin=/usr/lib/postgresql/18/bin/$client; cp "$bin" /clients/; \
      ldd "$bin" | awk '/=> \// {print $3}' | while read lib; do cp -L "$lib" /clients/lib/; done; \
    done
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN pip install --no-cache-dir uv==0.14.0 && uv sync --locked --no-dev --no-python-downloads
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY --from=clients /clients /opt/pg
RUN mkdir /vault && chown 10001:0 /vault && chmod 700 /vault && LD_LIBRARY_PATH=/opt/pg/lib /opt/pg/pg_dump --version
COPY netguard ./netguard
USER 10001
CMD ["python","-m","netguard.web"]
