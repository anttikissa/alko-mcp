FROM oven/bun:1.4.4

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
RUN bun --bun x playwright install --with-deps chromium
COPY src ./src
COPY scripts ./scripts
ENV ALKO_DB=/data/alko.sqlite
VOLUME /data
ENV NODE_ENV=production
ENV MCP_TRANSPORT=http

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD bun -e "fetch('http://localhost:8080/health').then(r => process.exit(r.ok ? 0 : 1))"

# Start the server
CMD ["bun", "src/server.ts"]
