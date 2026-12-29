# CAI Docker (WS964): phan loi + giao dien web chay nen, khong thay app
# desktop (khay he thong/micro/phim tat khong co trong Docker).
# Ban gon mac dinh khong OpenCode; ban kem OpenCode: --target cai-opencode.
# Khong nuong key/secret vao image: key nguoi dung tu gan trong Nang cao,
# luu o volume cau hinh tren may cua ho.
FROM node:26.15.1-slim AS cai
ENV NODE_ENV=production \
    CAI_ROOT=/opt/cai \
    CAI_MONITOR_HOST=0.0.0.0 \
    CAI_MONITOR_PORT=49380 \
    HOME=/home/cai \
    MALLOC_ARENA_MAX=1 \
    MALLOC_TRIM_THRESHOLD_=65536
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 cai \
 && mkdir -p /home/cai/.config/cai /home/cai/.local/share/cai \
      /home/cai/.cache/cai /home/cai/workspace /opt/cai \
 && chown -R cai:cai /home/cai
WORKDIR /opt/cai
COPY --chown=cai:cai . /opt/cai
USER cai
EXPOSE 49380
VOLUME ["/home/cai/.config/cai", "/home/cai/.local/share/cai", "/home/cai/workspace"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:49380/bat-dau').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--jitless", "--expose-gc", "--max-old-space-size=64", "--max-semi-space-size=2", "--optimize-for-size", "tools/cai-monitor/cai-monitor-boot.mjs"]

# Ban kem OpenCode chinh thuc (nang hon ban gon). Ghim phien ban khi build:
#   docker build --target cai-opencode --build-arg OPENCODE_VERSION=<ban> .
FROM cai AS cai-opencode
USER root
ARG OPENCODE_VERSION=latest
RUN npm install -g "@opencode/cli@${OPENCODE_VERSION}" && npm cache clean --force
USER cai
