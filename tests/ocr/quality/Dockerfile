FROM ubuntu:24.04
COPY runner-ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN sed -i 's#http://archive.ubuntu.com#https://archive.ubuntu.com#g; s#http://security.ubuntu.com#https://security.ubuntu.com#g' /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get -o Acquire::Retries=3 -o APT::Update::Error-Mode=any update -qq \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY --chmod=0555 finance-ocr /usr/local/bin/finance-ocr
WORKDIR /app
USER 65534:65534
ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
CMD ["/usr/local/bin/finance-ocr", "quality-self-test"]
