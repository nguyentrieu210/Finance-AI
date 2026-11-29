FROM ubuntu:24.04
RUN apt-get update -qq && apt-get install -y --no-install-recommends libreoffice-writer libreoffice-calc poppler-utils fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY --chmod=0555 finance-office-probe /usr/local/bin/finance-office-probe
WORKDIR /app
ENV HOME=/tmp LC_ALL=C.UTF-8
USER 65534:65534
CMD ["/usr/local/bin/finance-office-probe"]
