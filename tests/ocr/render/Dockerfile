FROM ubuntu:24.04
ARG UBUNTU_MIRROR=http://archive.ubuntu.com/ubuntu
RUN sed -i -E "s#http://(archive|security)\.ubuntu\.com/ubuntu/?#${UBUNTU_MIRROR}#g" /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 -o APT::Update::Error-Mode=any update -qq \
    && apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 install -y --no-install-recommends poppler-utils util-linux coreutils && rm -rf /var/lib/apt/lists/*
COPY --chmod=0555 finance-ocr /usr/local/bin/finance-ocr
WORKDIR /app
USER 65534:65534
ENV LC_ALL=C.UTF-8
CMD ["/usr/local/bin/finance-ocr", "render-self-test"]
