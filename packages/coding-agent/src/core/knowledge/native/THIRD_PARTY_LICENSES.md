# Local search model notices

The model bundle contains the following unmodified weights and tokenizers, renamed for use by the local engine. Loop pins the file hashes and upstream revisions in the knowledge catalog and preparation script.

- [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) from Microsoft, including the [INT8 ONNX export](https://huggingface.co/Xenova/multilingual-e5-small), is distributed under the MIT License. See the accompanying MIT license.
- [mmarco-mMiniLMv2-L12-H384-v1](https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1) from the Sentence Transformers project, including its INT8 ONNX export, is distributed under the Apache License, Version 2.0. See the accompanying Apache license.
- [PP-OCRv5 Mobile](https://github.com/PaddlePaddle/PaddleOCR) text detection and Chinese/English recognition models from PaddlePaddle, distributed as [RapidOCR ONNX exports](https://modelscope.cn/models/RapidAI/RapidOCR) with the embedded recognition dictionary, are licensed under the Apache License, Version 2.0. See the accompanying Apache license.

Each platform's engine includes a separate license inventory for Loop and its Rust dependencies. The shared ONNX Runtime archive includes its own notices.
