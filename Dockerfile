FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3456 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

# Install Chromium runtime deps & FFmpeg so slideshow rendering, kinetic captions, and Shorts work out of the box
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    curl \
    fonts-liberation \
    fonts-dejavu-core \
    python3-venv \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npx playwright install chromium --with-deps

# Subscription CLIs (Claude Code + OpenAI Codex) so text generation can use a
# logged-in plan instead of API keys. Logins live in /home/node/.claude and
# /home/node/.codex, which docker-compose mounts from ./cli-auth/.
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force
ENV CLAUDE_CONFIG_DIR=/home/node/.claude \
    CODEX_HOME=/home/node/.codex

# Antigravity CLI (agy), Google's official native installer. Settings/login live
# in /home/node/.gemini (mounted from ./cli-auth/agy).
RUN HOME=/tmp/agy-install bash -c 'curl -fsSL https://antigravity.google/cli/install.sh | bash' \
    && install -m 0755 "$(find /tmp/agy-install -type f -name agy | head -1)" /usr/local/bin/agy \
    && rm -rf /tmp/agy-install

# Free narration with no API key: Microsoft Edge neural voices (EDGE_TTS_VOICE).
RUN python3 -m venv /opt/edge-tts && /opt/edge-tts/bin/pip install --no-cache-dir edge-tts \
    && ln -s /opt/edge-tts/bin/edge-tts /usr/local/bin/edge-tts

COPY . .

RUN mkdir -p /app/data /app/config /app/logs /app/uploads /app/temp \
    && chown -R node:node /app /ms-playwright

USER node

EXPOSE 3456

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${PORT}/health || exit 1

CMD ["node", "index.js"]
