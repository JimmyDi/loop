import type { VoiceSourceDependency } from "./source-dependency-types";

export const sherpaSource = {
  revision: "8abb7c8f87eae85b2e75f9a4115236c978980add",
  sha256: "a5a7aac23fdc35fc4caf12e5a8ba63dc425ddb414904640bf13c4e7f38c3632b",
};

export const sherpaSourceDependencies: readonly VoiceSourceDependency[] = [
  {
    name: "kaldi-native-fbank",
    url: "https://codeload.github.com/csukuangfj/kaldi-native-fbank/tar.gz/refs/tags/v1.22.4",
    sha256: "257fea639585ca6ee00860493bb9d7ab32488b8a5407ffe434c1f361ea545fae",
    licenses: ["LICENSE"],
  },
  {
    name: "utf8proc",
    url: "https://codeload.github.com/JuliaStrings/utf8proc/tar.gz/refs/tags/v2.12.0",
    sha256: "f564011d38b2888d583d510b08e69ffa15aa117155db1b9b49ef1dfe1fa25111",
    licenses: ["LICENSE.md"],
  },
  {
    name: "kaldi-decoder",
    url: "https://codeload.github.com/k2-fsa/kaldi-decoder/tar.gz/refs/tags/v0.3.0",
    sha256: "b9f34cfb4fd3b1344100eead79ef4d37aa15962274b9e3056de345021f76a1b0",
    licenses: ["LICENSE"],
  },
  {
    name: "simple-sentencepiece",
    url: "https://codeload.github.com/pkufool/simple-sentencepiece/tar.gz/refs/tags/v0.7",
    sha256: "1748a822060a35baa9f6609f84efc8eb54dc0e74b9ece3d82367b7119fdc75af",
    licenses: ["LICENSE"],
  },
  {
    name: "json",
    url: "https://codeload.github.com/nlohmann/json/tar.gz/refs/tags/v3.12.0",
    sha256: "4b92eb0c06d10683f7447ce9406cb97cd4b453be18d7279320f7b2f025c10187",
    licenses: ["LICENSE.MIT"],
  },
  {
    name: "eigen",
    // Eigen 5.0.1, pinned to the matching commit in the mirror used by ONNX Runtime.
    url: "https://codeload.github.com/eigen-mirror/eigen/tar.gz/bc3b39870ecb690a623a3f49149a358b95c5781d",
    sha256: "5f6557d1aca6e959a4b955c55f2935261fd30de59c0c79e35bc6d5cbe1de22d1",
    licenses: [
      "LICENSE",
      "COPYING.BSD",
      "COPYING.APACHE",
      "COPYING.MPL2",
      "COPYING.README",
      "COPYING.MINPACK",
    ],
  },
  {
    name: "openfst",
    url: "https://codeload.github.com/csukuangfj/openfst/tar.gz/refs/tags/v1.8.5-2026-07-09",
    sha256: "2ff712a32952fcb01d351121a6bc8ccf4fdc6b2aa06ce8df2b3095dedd518c0e",
    licenses: ["COPYING", "AUTHORS"],
  },
  {
    name: "kaldifst",
    url: "https://codeload.github.com/k2-fsa/kaldifst/tar.gz/refs/tags/v1.8.0",
    sha256: "3f247b7e5a2409071202f5e2bc6200060f66728c0a3443c03923ad2723e040b3",
    licenses: ["LICENSE"],
  },
  {
    name: "kissfft",
    url: "https://codeload.github.com/mborgerding/kissfft/zip/febd4caeed32e33ad8b2e0bb5ea77542c40f18ec",
    extension: ".zip",
    sha256: "497103e664168ebe39580b757adbe616f6cf85a16572af581ca7bc42d0ab13fd",
    licenses: ["COPYING"],
  },
];
