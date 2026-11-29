// Native bridge to the pinned upstream PaddleOCR 3.1.1 C++ implementation.
#include <include/args.h>
#include <include/paddleocr.h>
#include <paddle_inference_api.h>
#include <opencv2/imgcodecs.hpp>
#include <nlohmann/json.hpp>
#include <cmath>
#include <fstream>
#include <iostream>
#include <string>

// GetVersion() returns either a version or the documented multiline
// "version: ...", "commit: ...", "branch: ..." report. Check the exact
// version field; never accept a substring, prerelease, or different version.
static std::string verified_runtime_version(const std::string &reported) {
  if (reported.size() > 256) return {};
  if (reported == "3.0.0") return reported;
  const auto end = reported.find('\n');
  auto first = reported.substr(0, end);
  if (!first.empty() && first.back() == '\r') first.pop_back();
  const std::string prefix = "version: ";
  if (first.compare(0, prefix.size(), prefix) != 0) return {};
  const auto version = first.substr(prefix.size());
  return version == "3.0.0" ? version : std::string{};
}

int main(int argc, char **argv) {
  if (argc == 2 && std::string(argv[1]) == "--runtime-version") {
    if (verified_runtime_version("version: 3.0.0\ncommit: abc\nbranch: release/3.0\n") != "3.0.0" ||
        verified_runtime_version("3.0.0") != "3.0.0" ||
        !verified_runtime_version("version: 3.0.0-rc1").empty() ||
        !verified_runtime_version("version: 3.0.1").empty() ||
        !verified_runtime_version("wrong version: 3.0.0").empty()) return 66;
    const auto reported = paddle_infer::GetVersion();
    if (reported.empty() || reported.size() > 256) return 66;
    std::cout << nlohmann::json(reported).dump() << "\n";
    return 0;
  }
  if (argc != 6) return 65;
  const auto runtime = verified_runtime_version(paddle_infer::GetVersion());
  if (runtime.empty()) return 66;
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
  if (image.empty() || image.cols != 1800 || image.rows != 480) return 67;
  cv::setNumThreads(2);
  PaddleOCR::PPOCR engine;
  const auto rows = engine.ocr(image, true, true, false);
  if (rows.empty() || rows.size() > 10000) return 68;
  auto detections = nlohmann::json::array();
  std::size_t total = 0;
  for (const auto &row : rows) {
    if (row.box.size() != 4 || !std::isfinite(row.score) ||
        row.score < 0 || row.score > 1 || row.text.empty() ||
        row.text.size() > 4096) return 69;
    total += row.text.size();
    if (total > 262144) return 70;
    for (const auto &point : row.box)
      if (point.size() != 2 || point[0] < 0 || point[0] > image.cols ||
          point[1] < 0 || point[1] > image.rows) return 71;
    detections.push_back({{"points", row.box}, {"text", row.text},
                         {"confidence_bps", static_cast<int>(row.score * 10000)}});
  }
  // Source revision is verified before compilation by the build recipe.
  const auto json = nlohmann::json{{"version", "3.1.1"}, {"runtime", runtime},
                                  {"detections", detections}}.dump();
  if (json.size() > 2 * 1024 * 1024) return 72;
  std::ofstream out(argv[5], std::ios::binary | std::ios::trunc);
  out.write(json.data(), json.size());
  out.close();
  if (!out) return 73;
  return 0;
}
