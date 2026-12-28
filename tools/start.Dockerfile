FROM node:22-bookworm-slim AS node
FROM rust:1.90-slim-bookworm AS wasm
RUN rustup target add wasm32-unknown-unknown && \
    mkdir -p /opt/wasm/bin && cp "$(rustc --print sysroot)/bin/rustc" /opt/wasm/bin/ && \
    cp -a "$(rustc --print sysroot)/lib" /opt/wasm/ && chmod -R a+rX /opt/wasm
FROM ghcr.io/ngomes82/rattle-toolchain@sha256:501c5389f850cc1356c63205587d2d76e04bedc8c134a5a1dbdc0458b72d5972
USER root
WORKDIR /opt/rattle/rattle
RUN sha256sum -c ../binaries.sha256 && apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl jq libcurl4-openssl-dev libssl-dev openssl postgresql socat && \
    curl -fsSL https://github.com/mikefarah/yq/releases/download/v4.54.1/yq_linux_amd64 -o /usr/local/bin/yq && \
    echo '8e34fc298390875de416e6a4afcb8cabeceb25d9aa8506c1a2f9353cf702ea5f  /usr/local/bin/yq' | sha256sum -c - && \
    chmod 755 /usr/local/bin/yq
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=wasm /opt/wasm /opt/wasm
ENV PATH="/opt/wasm/bin:${PATH}"
USER ubuntu
RUN node --version && echo "pub fn ready() {}" | rustc --crate-type=cdylib --target wasm32-unknown-unknown -o /tmp/probe.wasm -
RUN mkdir -p /home/ubuntu/.cache/rwf && echo 'build --disk_cache=/home/ubuntu/.cache/rwf/actions' >> user.bazelrc
ENV RATTLE_ROOT=/opt/rattle/rattle RWF_CONTAINER=1
