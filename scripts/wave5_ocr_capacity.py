"""Synthetic OCR capacity diagnostic: four concurrent dossiers, twenty pages each."""
import concurrent.futures
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time

from PIL import Image, ImageDraw, ImageFont


def main():
    # Compile once; compilation time is not OCR or extraction latency.
    build = subprocess.run(
        ["cargo", "test", "--locked", "-p", "finance-extraction", "--test",
         "wave5_ocr_capacity", "--no-run", "--message-format=json"],
        check=True, capture_output=True, text=True, timeout=600,
    )
    binaries = [
        row["executable"] for line in build.stdout.splitlines()
        if (row := json.loads(line)).get("reason") == "compiler-artifact"
        and row.get("target", {}).get("name") == "wave5_ocr_capacity"
        and row.get("executable")
    ]
    assert len(binaries) == 1
    binary = str(Path(binaries[0]).resolve())
    barrier = threading.Barrier(4, timeout=30)
    with tempfile.TemporaryDirectory(prefix="finance-w5-ocr-") as directory:
        root = Path(directory)
        font = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 68
        )
        for dossier in range(1, 5):
            target = root / str(dossier)
            target.mkdir()
            for page in range(1, 21):
                image = Image.new("RGB", (1800, 480), "white")
                ImageDraw.Draw(image).text(
                    (90, 90), f"Tổng thanh toán: {125000 + dossier * 100 + page}",
                    font=font, fill="black",
                )
                image.save(target / f"page-{page}.png")

        def process(dossier):
            target = root / str(dossier)
            env = dict(os.environ, OMP_THREAD_LIMIT="1")
            barrier.wait()
            start = time.monotonic()
            for page in range(1, 21):
                stem = target / f"page-{page}"
                subprocess.run(
                    ["tesseract", str(stem.with_suffix(".png")), str(stem),
                     "-l", "vie", "--psm", "6", "tsv"],
                    env=env, check=True, timeout=30, capture_output=True,
                )
                assert stem.with_suffix(".tsv").stat().st_size < 1024 * 1024
            env.update(FINANCE_W5_OCR_DIR=str(target),
                       FINANCE_W5_OCR_DOSSIER=str(dossier))
            subprocess.run(
                [binary, "--ignored", "--exact", "twenty_page_candidates"],
                env=env, check=True, timeout=30,
            )
            return time.monotonic() - start

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            times = sorted(pool.map(process, range(1, 5)))
        p95 = times[math.ceil(len(times) * 0.95) - 1]
        print(json.dumps({
            "probe": "W5_OCR_CAPACITY", "dossiers": 4, "pages_per_dossier": 20,
            "workers": 4, "provider": "Tesseract vie CPU",
            "samples_seconds": times, "p95_seconds": p95,
            "target_le_120s": p95 <= 120,
            "scope": "synthetic page OCR and local extraction; not staging acceptance",
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
