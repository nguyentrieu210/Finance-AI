FROM ubuntu:24.04
COPY --chmod=0444 DejaVuSans.ttf /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
COPY --chmod=0555 finance-ocr /usr/local/bin/finance-ocr
WORKDIR /app
USER 65534:65534
ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
CMD ["/usr/local/bin/finance-ocr", "quality-self-test"]
