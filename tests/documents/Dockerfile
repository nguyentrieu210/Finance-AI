# Isolated document runtime qualification only; not a deployment image.
FROM ubuntu:24.04
RUN apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 update -qq \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 install -y --no-install-recommends clamav-daemon tesseract-ocr tesseract-ocr-vie fonts-dejavu-core ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp LC_ALL=C.UTF-8 OMP_THREAD_LIMIT=1
