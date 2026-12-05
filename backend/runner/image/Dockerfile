FROM node:22-bookworm-slim AS js
WORKDIR /workspace
COPY run.mjs /opt/ninjaclaw/run.mjs
USER node
ENTRYPOINT ["node", "/opt/ninjaclaw/run.mjs"]

FROM js AS toolchains
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 openjdk-17-jdk-headless g++ \
    && rm -rf /var/lib/apt/lists/*
USER node

FROM js AS runner
