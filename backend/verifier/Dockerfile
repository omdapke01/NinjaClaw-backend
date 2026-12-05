FROM node:22-bookworm-slim
RUN npm install --prefix /opt/verifier --ignore-scripts --no-audit --no-fund typescript@5.9.3
COPY check.mjs /opt/verifier/check.mjs
USER node
ENTRYPOINT ["node", "/opt/verifier/check.mjs"]
