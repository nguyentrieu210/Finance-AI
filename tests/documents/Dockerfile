# Isolated document runtime qualification only; not a deployment image.
FROM ubuntu:24.04
ARG UBUNTU_MIRROR=http://archive.ubuntu.com/ubuntu
RUN sed -i -E "s#http://(archive|security)\.ubuntu\.com/ubuntu/?#${UBUNTU_MIRROR}#g" /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o APT::Update::Error-Mode=any update -qq \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 install -y --no-install-recommends clamav-daemon tesseract-ocr tesseract-ocr-vie fonts-dejavu-core ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp LC_ALL=C.UTF-8 OMP_THREAD_LIMIT=1
