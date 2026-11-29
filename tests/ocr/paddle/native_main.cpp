// Native bridge to the pinned upstream PaddleOCR 3.1.1 C++ implementation.
#include <include/args.h>
#include <include/paddleocr.h>
#include <paddle_inference_api.h>
#include <opencv2/imgcodecs.hpp>
#include <nlohmann/json.hpp>
#include <cmath>
#include <fstream>
#include <iostream>

int main(int argc, char **argv) {
  if (argc != 6) { std::cerr << "probe: invalid argument count\\n"; return 65; }
  const auto runtime = paddle_infer::GetVersion();
  if (runtime != "3.0.0") { std::cerr << "probe: runtime version mismatch\\n"; return 65; }
  FLAGS_det = true; FLAGS_rec = true; FLAGS_cls = false;
  FLAGS_use_angle_cls = false; FLAGS_use_gpu = false;
  FLAGS_use_tensorrt = false; FLAGS_enable_mkldnn = false;
  FLAGS_cpu_threads = 2; FLAGS_precision = "fp32";
  FLAGS_det_model_dir = argv[2]; FLAGS_rec_model_dir = argv[3];
  FLAGS_rec_char_dict_path = argv[4]; FLAGS_det_db_unclip_ratio = 2.5;
  FLAGS_limit_type = "max"; FLAGS_limit_side_len = 960;
  FLAGS_rec_batch_num = 1; FLAGS_rec_img_h = 48; FLAGS_rec_img_w = 320;
  FLAGS_visualize = false; FLAGS_benchmark = false;
  const auto image = cv::imread(argv[1], cv::IMREAD_COLOR);
  if (image.empty() || image.cols != 1800 || image.rows != 480) { std::cerr << "probe: synthetic raster load or dimensions failed\\n"; return 65; }
  cv::setNumThreads(2);
  PaddleOCR::PPOCR engine;
  const auto rows = engine.ocr(image, true, true, false);
  if (rows.empty() || rows.size() > 10000) { std::cerr << "probe: inference returned empty or oversized result\\n"; return 65; }
  auto detections = nlohmann::json::array();
  std::size_t total = 0;
  for (const auto &row : rows) {
    if (row.box.size() != 4 || !std::isfinite(row.score) ||
        row.score < 0 || row.score > 1 || row.text.empty() ||
        row.text.size() > 4096) { std::cerr << "probe: inference row validation failed\\n"; return 65; }
    total += row.text.size();
    if (total > 262144) { std::cerr << "probe: aggregate text limit exceeded\\n"; return 65; }
    for (const auto &point : row.box)
      if (point.size() != 2 || point[0] < 0 || point[0] > image.cols ||
          point[1] < 0 || point[1] > image.rows) return 65;
    detections.push_back({{"points", row.box}, {"text", row.text},
                         {"confidence_bps", static_cast<int>(row.score * 10000)}});
  }
  // Source revision is verified before compilation by the build recipe.
  const auto json = nlohmann::json{{"version", "3.1.1"}, {"runtime", runtime},
                                  {"detections", detections}}.dump();
  if (json.size() > 2 * 1024 * 1024) { std::cerr << "probe: output size limit exceeded\\n"; return 65; }
  std::ofstream out(argv[5], std::ios::binary | std::ios::trunc);
  out.write(json.data(), json.size());
  out.close();
  if (!out) { std::cerr << "probe: bounded result file write failed\\n"; return 65; }\n  return 0;
}
