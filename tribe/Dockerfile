# Optional TRIBE v2 attention scorer. Enable with: docker compose --profile tribe up -d
# Needs a Hugging Face token with access to meta-llama/Llama-3.2-3B (HF_TOKEN).
# A GPU is strongly recommended (see docker-compose.gpu.yml); CPU works but is slow.
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ARG TRIBE_REF=main
RUN git clone --depth 1 --branch ${TRIBE_REF} https://github.com/facebookresearch/tribev2 /opt/tribev2 \
    && pip install --no-cache-dir -e /opt/tribev2 \
    # TRIBE shells out to `uvx` (e.g. for transcription); uv provides it.
    && pip install --no-cache-dir uv \
    && python -m spacy download en_core_web_lg
RUN useradd -m -u 1000 tribe && mkdir -p /cache && chown tribe /cache
COPY server.py /srv/server.py
USER tribe
ENV HF_HOME=/cache/hf \
    UV_CACHE_DIR=/cache/uv \
    XDG_CACHE_HOME=/cache
EXPOSE 8090
CMD ["python", "/srv/server.py"]
