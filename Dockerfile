FROM node:24-bookworm-slim

LABEL org.opencontainers.image.title="netilion-planning"

ENV NODE_ENV=production \
    STORY_MAP_HOST=0.0.0.0 \
    STORY_MAP_PORT=8765 \
    NODE_OPTIONS=--max-old-space-size=256

WORKDIR /app
COPY --chown=node:node jira-bridge.mjs jira-auth.mjs user-story-map.html ./
USER node

EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:8765/healthz').then(response=>process.exit(response.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "jira-bridge.mjs"]