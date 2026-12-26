# Model & Runtime Licenses

All weights and runtimes bundled in this repository are permissively licensed
and redistributed with their notices, as required.

| Path | What | Source | License |
| --- | --- | --- | --- |
| `public/models/ball/dfine_nano_coco.onnx` | D-FINE-Nano COCO ball detector (ICLR 2025 Spotlight) | `huggingface.co/inference4j/dfine-nano-coco` (conversion of IDEA-Research D-FINE) | Apache-2.0 |
| `public/models/mask/edgetam_s512_m2_fp16.task` | EdgeTAM-S512 (Meta CVPR 2025) packaged as a MediaPipe MaskTracker task | `huggingface.co/litert-community/MediaPipe-MaskTracker-EdgeTAM` | Apache-2.0 |
| `public/models/segmenter/selfie_segmenter.tflite` | MediaPipe ImageSegmenter selfie segmenter (fp16) | `storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter` | Apache-2.0 |
| `public/models/pose_landmarker_{lite,full}.task` | MediaPipe Pose Landmarker | `storage.googleapis.com/mediapipe-models/pose_landmarker` | Apache-2.0 |
| `public/mediapipe/wasm/*` | MediaPipe tasks-vision WASM glue (npm `@mediapipe/tasks-vision` 1.5.0) | npm | Apache-2.0 |
| `public/ort/*` | onnxruntime-web WASM runtime (npm `onnxruntime-web` 1.31.1) | npm | MIT |

Gated / licensed assets are **never** committed: the SAM 3.1 checkpoints
(`facebook/sam3`, released 2026-03-27), SAM 3D Body
(`facebook/sam-3d-body-dinov3`) and SMPL-X model files are downloaded by the
optional workers with **your own** tokens, per the Engine Hub docs.
