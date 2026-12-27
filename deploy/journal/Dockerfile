FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    gettext-base \
    libcurl4t64 \
    libssl3t64 \
    nginx-light \
    openssl \
    postgresql \
    postgresql-client \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/rwf/app /opt/rwf/sql /var/lib/rwf-pgdata \
    && chown -R postgres:postgres /var/lib/rwf-pgdata

COPY build/journal-app/ /opt/rwf/app/
COPY examples/journal/Migrations/ /opt/rwf/sql/
COPY examples/journal/Fixtures.sql /opt/rwf/sql/Fixtures.sql
COPY src/offline.sql /opt/rwf/sql/offline.sql
COPY src/refresh.sql /opt/rwf/sql/refresh.sql
COPY deploy/journal/nginx.conf.template /opt/rwf/nginx.conf.template
COPY deploy/journal/entrypoint.sh /opt/rwf/entrypoint.sh

RUN chmod 755 /opt/rwf/entrypoint.sh /opt/rwf/app/app

ENV PORT=8080 \
    RWF_WORKERS=1 \
    RWF_DEMO_RESET_HOURS=6

EXPOSE 8080

CMD ["/opt/rwf/entrypoint.sh"]
