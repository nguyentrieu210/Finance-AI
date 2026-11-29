FROM ubuntu:24.04
RUN apt-get update -qq && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY --chmod=0555 finance-ocr /usr/local/bin/finance-ocr
WORKDIR /app
USER 65534:65534
ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
CMD ["/usr/local/bin/finance-ocr", "quality-self-test"]
