FROM ubuntu:24.04
RUN apt-get update -qq && apt-get install -y --no-install-recommends poppler-utils util-linux coreutils && rm -rf /var/lib/apt/lists/*
COPY --chmod=0555 finance-ocr /usr/local/bin/finance-ocr
WORKDIR /app
USER 65534:65534
ENV LC_ALL=C.UTF-8
CMD ["/usr/local/bin/finance-ocr", "render-self-test"]
