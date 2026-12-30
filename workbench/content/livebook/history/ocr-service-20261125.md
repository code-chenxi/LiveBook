# OCR 推理服务（PP-StructureV3）设计与版本锁定

> 状态：骨架已实施，修复单页接口 numpy 缺陷（#62 + #74）；真实单页推理仍受本机内存限制未验收，记录见第 7 节
> 目录：`ocr/`
> 关联需求：`HANDOFF.md` 第 2.3 节（扫描 PDF 与 OCR）、第 6 节（OCR 处理流程）

## 1. 职责边界

| 侧 | 负责 | 不负责 |
|---|---|---|
| Java 主应用（`livebook-core`） | 文字层覆盖检测、页面渲染、任务状态机（排队 → 渲染 → 识别 → 完成/失败）、进度、重试、`livebook_ocr_job` / `livebook_ocr_block` 入库、人工校对版本 | 版面分析、文字识别、公式 LaTeX、阅读顺序 |
| OCR 服务（`ocr/`） | 接收一页位图，返回区块类型、坐标、阅读顺序、文本、LaTeX/HTML、置信度 | 任务调度、结果持久化、对象存储、鉴权、页码来源 |

服务完全无状态：不连 PostgreSQL、不连 Redis、不读 MinIO、不落推理结果，重启后不需要恢复任何业务数据。
模型权重只是可重新下载的缓存，不属于业务备份（备份口径仍为 PostgreSQL + MinIO）。

## 2. 文件清单

```text
ocr/
├── Dockerfile          # Python 3.12 + PaddlePaddle CPU 3.3.1 + PaddleOCR 3.7.0
├── requirements.txt    # 全部依赖精确版本（含 paddlex[ocr] 传递依赖）
├── app.py              # FastAPI：GET /health、POST /v1/ocr/page
├── entrypoint.sh       # 首启模型下载与预热，之后直接起 uvicorn
├── smoke_test.py       # 单页自检：合成页 → 调接口 → 打印区块结构与耗时
├── .dockerignore
└── README.md           # 构建、运行、接口示例、资源与排障
```

## 3. 版本锁定（CPU）

| 组件 | 版本 | 说明 |
|---|---|---|
| Python | 3.12（`python:3.12-slim`） | PaddlePaddle 3.3.1 提供 cp312 manylinux x86_64 CPU 轮子 |
| PaddlePaddle | `3.3.1`（CPU 版，PyPI 默认轮子即 CPU） | 不在镜像里安装 `nvidia-*`，GPU 为后续可选配置 |
| PaddleOCR | `3.7.0` | 提供 `PPStructureV3` 流水线 |
| PaddleX | `3.7.2` | PaddleOCR 3.7.0 声明 `paddlex[ocr-core]<3.8,>=3.7.0`，锁定实际解析结果 |
| OpenCV | `opencv-contrib-python==4.10.0.84` | 由 paddlex 固定，不可随意升级 |
| NumPy | `2.3.5` | 满足 paddlex `>=1.24,<2.4` |
| FastAPI / Uvicorn | `0.165.0` / `0.54.0` | 服务层 |

锁定策略：

- `requirements.txt` 钉住全部直接与传递依赖；构建期不做版本回溯。
- 镜像内 `pip freeze` 应与 `requirements.txt` 一致，升级后以实际解析结果回写。
- 升级任一组件必须整组重装，并重跑第 7 节验收（模型与代码强绑定，混跑会加载不匹配的 `.pdmodel`）。

**已知缺陷：MKLDNN 必须关闭。** PaddlePaddle 3.3.1 CPU 版在 oneDNN（MKLDNN）模式下做版面检测推理会抛
`NotImplementedError: (Unimplemented) ConvertPirAttribute2RuntimeAttribute not support [pir::ArrayAttribute<pir::DoubleAttribute>]`
（`onednn_instruction.cc:116`），整页推理必失败。因此 `ocr/app.py` 固定 `ENABLE_MKLDNN = False`
（不开放环境变量，避免误开启），代价是 CPU 单页耗时上升；升级 PaddlePaddle 后需实测通过再评估开启。
`paddlex` 自带的 `PADDLE_PDX_DISABLE_MKLDNN_MODEL_BL` 只是“忽略黑名单”，不能按模型关 MKLDNN，不可用于绕过此缺陷。<br>
（2026-11-25 实测：镜像 `livebook/ocr:1.0`，开启 MKLDNN 时版面检测推理即刻抛上述异常；关闭后 A5 单页推理通过，耗时约 98s，见第 7 节。）

## 4. 接口契约

### 4.1 健康检查

```http
GET /health
```

```json
{
  "status": "ok",
  "ready": true,
  "engine": {
    "name": "PP-StructureV3",
    "paddleocr": "3.7.0",
    "paddlepaddle": "3.3.1",
    "paddlex": "3.7.2",
    "device": "cpu",
    "lang": "ch",
    "formula_recognition": true,
    "table_recognition": true,
    "mkldnn": false
  },
  "error": null,
  "limits": { "max_image_mb": 24.0, "max_concurrency": 1 }
}
```

`status` 取值：`ok`（模型已加载）/ `loading`（首次预热中，HTTP 200）/ `error`（加载失败，HTTP 503，`error` 带原因）。

`status=error` 时状态码为 503，保证 Docker healthcheck（`curl -sf`）把坏引擎判为不健康，不会带着坏引擎长期存活。

### 4.2 单页推理

```http
POST /v1/ocr/page
Content-Type: application/json

{
  "image_base64": "<JPEG/PNG 的 Base64，不含 data: 前缀>",
  "page_no": 12,
  "options": {
    "doc_orientation_classify": true,
    "doc_unwarping": false,
    "formula_recognition": true,
    "table_recognition": true
  }
}
```

响应：

```json
{
  "schema_version": 1,
  "engine": { "...": "同 /health" },
  "page_no": 12,
  "image": { "width": 1654, "height": 2339 },
  "preprocess": { "orientation_enabled": true, "unwarping_enabled": false, "rotate_angle": 0.0 },
  "blocks": [
    {
      "order": 0,
      "type": "doc_title",
      "bbox": [120.0, 180.0, 1530.0, 240.0],
      "bbox_norm": [0.072552, 0.076956, 0.92503, 0.102608],
      "text": "第 3 章 索引与查询优化",
      "latex": null,
      "html": null,
      "confidence": 0.9873
    }
  ],
  "lines": [
    { "text": "...", "confidence": 0.9812, "bbox": [122.0, 185.0, 800.0, 220.0], "bbox_norm": [0.07, 0.079, 0.48, 0.094] }
  ],
  "elapsed_ms": 8421
}
```

字段约定：

| 字段 | 含义 |
|---|---|
| `blocks[].order` | 阅读顺序，0 基；即 PP-StructureV3 的区块排列顺序（双栏页按栏先后还原） |
| `blocks[].type` | 版面标签原样透传：`text`、`doc_title`、`paragraph_title`、`table`、`formula`、`image`、`figure_title`、`header`、`footer`、`number`、`list`、`seal`、`chart` 等 |
| `blocks[].bbox` | 像素坐标 `[x0,y0,x1,y1]`，坐标系见 4.3 |
| `blocks[].bbox_norm` | 同上归一化到 0~1（除以 `image.width/height`），前端覆盖层用这个值适配缩放 |
| `blocks[].text` | 文字类区块的识别文本；表格/公式区块为 `null` |
| `blocks[].latex` | 公式区块的 LaTeX（PP-StructureV3 公式子模型输出）；其余为 `null` |
| `blocks[].html` | 表格区块的 HTML（表格子模型输出）；其余为 `null` |
| `blocks[].confidence` | 区块内文字行按字符数加权的平均识别置信度；表格/公式等无文字行的区块为 `null`，Java 侧按“需人工校对”处理 |
| `lines[]` | 整页 OCR 文本行（含坐标与置信度），供 Java 侧生成可选择文字层与低置信提示 |
| `elapsed_ms` | 服务端单页推理耗时（不含网络） |

### 4.3 坐标空间与方向矫正

- 默认开启方向分类（`doc_orientation_classify=true`），响应返回 `preprocess.rotate_angle`；调用方按该角度把 `bbox` 反旋转即可映射回原页。
- 默认关闭去畸变（`doc_unwarping=false`）：去畸变会把区块坐标变换到另一张图上，导致覆盖层无法直接映射；确需处理书脊弯曲时由调用方显式开启，并自行承担坐标还原。
- `image.width/height` 恒为**调用方传入位图**的尺寸，归一化坐标以它为基准。
- 缩放/重新渲染不需要重新推理：`bbox_norm` 是分辨率无关的。

### 4.4 错误码

| HTTP | 场景 |
|---|---|
| 400 | Base64 非法、图片为空、图片无法解码 |
| 413 | 位图超过 `LIVEBOOK_OCR_MAX_IMAGE_MB` |
| 429 | 同时在途请求已达到 `LIVEBOOK_OCR_MAX_CONCURRENCY`，调用方稍后重试 |
| 503 | 模型仍在预热或加载失败（响应体带原因） |
| 500 | 引擎返回空结果 |

并发模型：`_infer_lock` 保证引擎本身串行推理（PP-StructureV3 的 pipeline 对象不可重入）；
`LIVEBOOK_OCR_MAX_CONCURRENCY` 是同时在途请求上限，超出直接返回 429，不排队，避免请求堆在锁上把 CPU 压满。
CPU 部署保持 1 即可，Java 侧按 429 退避重试。

## 5. 模型缓存

| 项 | 值 |
|---|---|
| 缓存根 | `PADDLE_PDX_CACHE_HOME`，默认 `/models` |
| 权重目录 | `/models/official_models/<模型名>` |
| 完成标记 | `/models/.models-ready-<paddlex 版本>`，存在即跳过下载与预热 |
| 本地开发卷 | 命名卷 `chenxi_ocr_models`（`env/docker-compose.yml`） |
| 生产目录 | bind mount `docker/ocr/models/`（`docker/docker-compose.yml`，已被 `.gitignore` 排除） |
| 离线/免预热 | `LIVEBOOK_OCR_SKIP_WARMUP=1`，跳过下载；缓存为空时首个请求会补下载 |
| 备份口径 | **不进备份**；删除缓存只需重新启动容器重新下载 |

首次启动加载的模型（PP-StructureV3 全链路）：文档方向分类 `PP-LCNet_x1_0_doc_ori`、版面块检测 `PP-DocBlockLayout`、版面区域检测 `PP-DocLayout_plus-L`、文本行方向 `PP-LCNet_x1_0_textline_ori`、文字检测 `PP-OCRv5_server_det`、文字识别 `PP-OCRv5_server_rec`、表格分类 `PP-LCNet_x1_0_table_cls`、表格结构 `SLANeXt_wired`、公式识别等。

- 档位可切：`LIVEBOOK_OCR_DET_MODEL` / `LIVEBOOK_OCR_REC_MODEL`，默认 `PP-OCRv5_server_det` / `PP-OCRv5_server_rec`；内存受限的 CPU 机器可切 `PP-OCRv5_mobile_det` / `PP-OCRv5_mobile_rec`，更省内存与时间，密集小字精度下降。切档后需等待新模型下载（缓存标记按 paddlex 版本，不会自动失效，不会误用旧权重）。

模型源默认 HuggingFace（`PADDLE_PDX_MODEL_SOURCE` 默认 `huggingface`），首次启动直连 `huggingface.co` 下载。

- 换源：`PADDLE_PDX_MODEL_SOURCE=modelscope` 走 ModelScope；或用 PaddleX 实际读取的镜像变量
  `PADDLE_PDX_HUGGING_FACE_ENDPOINT=https://hf-mirror.com`（镜像里 `paddlex/utils/flags.py` 只读这个变量，
  `HF_ENDPOINT` 对它无效——2026-11-25 实测：容器设了 `HF_ENDPOINT`，下载请求仍直连 `huggingface.co`）。
- 镜像端点与 ModelScope 两条换源路径都**未实测**（本次直连下载成功，未切换）；在受限网络验证前先按默认直连。

## 6. Compose 接入

| 环境 | 文件 | 服务名 | 容器名 | 端口 | 容器内地址 |
|---|---|---|---|---|---|
| 本地开发 | `env/docker-compose.yml` | `ocr` | `livebook-ocr` | `${LIVEBOOK_OCR_PORT:-8902}` → 8000 | `http://livebook-ocr:8000` |
| 生产 | `docker/docker-compose.yml` | `ocr` | （compose 默认） | 不发布 | `http://ocr:8000` |

- `app` 不声明对 `ocr` 的 `depends_on`：OCR 首次启动要下载模型数分钟，不应阻塞后端启动；OCR 不可用时后端只让 OCR 任务失败，其余功能不受影响。
- 内存上限 8192M（A5 单页实测峰值 6.43GiB，A4 在本机 7.39GB VM 上仍 OOM；建议机器空闲内存 ≥ 12GB）；CPU 线程 `LIVEBOOK_OCR_CPU_THREADS`（默认 4）。
- 并发：引擎内部始终串行（pipeline 不可重入）；`LIVEBOOK_OCR_MAX_CONCURRENCY` 限制同时在途请求数，超出返回 429 不排队，CPU 部署保持 1。
- 环境变量在 `env/.env.example` 与 `docker/.env.example` 同步登记。

## 7. 验收记录

环境：Windows 11 + Docker Desktop（Linux 容器，VM 内存 7.39GB，宿主 15.2GB / 验收时可用 0.7GB），CPU 推理，模型缓存复用卷 `livebook_ocr_verify62_models`。容器按 Compose 等价配置启动（`LIVEBOOK_OCR_CPU_THREADS=4`、公式/表格开启、server 档模型）。

| 项 | 命令 / 操作 | 结果 |
|---|---|---|
| 镜像构建 | `docker build -t livebook/ocr:1.0 ocr/` | 成功，镜像 2.65GB（不含模型权重） |
| 依赖锁定 | 构建期 `pip install -r ocr/requirements.txt` | 成功：paddlepaddle 3.3.1（CPU）、paddleocr 3.7.0、paddlex 3.7.2 |
| 模型下载与流水线加载 | 容器首启预热（13 个子模型，命中缓存） | 成功：`pipeline ready`，`engine.paddleocr=3.7.0 / paddlepaddle=3.3.1 / paddlex=3.7.2` |
| 首启预热推理 | 预热内 `run_page(build_sample_page(800, 1100))` | 成功：`blocks=5 lines=7 elapsed_ms=98340` |
| 单页推理接口 | `docker exec ocr74 python /app/smoke_test.py --url http://localhost:8000` | **HTTP 200**：`schema_version=1`、`image{800x1100}`、`preprocess{rotate_angle:0.0}`、`blocks=5`、`lines=7`、`elapsed_ms=98336`；区块类型 `doc_title` + 4×`text`，置信度 `0.3023/0.9654/0.6925/0.9819/0.9327`，`bbox_norm` 齐全 |
| 内存峰值 | `docker stats` 采样（2s 一次） | 首启加载+预热峰值 **6.43GiB**（无上限容器）；8192M 上限可容纳 A5 页 |
| 缓存复用 | `docker restart ocr74` | 日志 `[entrypoint] 模型缓存已就绪（/models，paddlex=3.7.2），跳过下载`，重启后不再下载 |
| Compose 解析（生产） | `docker compose -f docker/docker-compose.yml --env-file <占位 env> config -q` | exit 0（真实 `.env` 不入库，验证用 `.env.example` 占位） |
| Compose 解析（本地） | `docker compose -f env/docker-compose.yml --env-file <占位 env> config -q` | exit 0，`ocr` 服务、`ocr_models` 卷与 `build: ../ocr` 解析正确 |
| 接口 500 缺陷 | 修复前日志 | `_ocr_lines` 对 numpy `rec_boxes`/`rec_scores` 用 `or` 取默认 → `ValueError: The truth value of an array ... is ambiguous`，任何真实页面都 500；改为 `_first_present()` 后同上表 HTTP 200 |
| A4/150DPI 单页 | 同一容器请求 1240x1754 | **未验证**：本机容器被 OOM 杀死（exit 137，`OOMKilled=true`，峰值 6.43GiB 后触顶），与 A4 需要的 >6.4GiB 峰值有关；需空闲内存 ≥ 12GB 的机器复测 |
| 错误码（400/413/429） | 构造非法 Base64、超大图、并发请求 | **未验证**：本次只验正常链路；代码路径见 4.4 节 |
| mobile 档模型 | `LIVEBOOK_OCR_DET_MODEL=PP-OCRv5_mobile_det` 等 | **未验证**：档位只接入代码与配置，未实测精度/内存差异 |
| 编码自查 | `git diff --cached` 后按 AGENTS 第 5 节做乱码 grep（U+FFFD）；`ocr/` 下 `file -b` 为 UTF-8 | 改动无命中（仓库内 `backup/` 的 GBK 数据库转储为基线既有文件，不在本次改动内） |

结论：**单页推理已在 CPU 上通过验收**（A5 合成页，公式/表格开启，server 档模型），接口返回区块类型、坐标、阅读顺序、文本与置信度，模型缓存重启复用。A4 及以上页面在本机内存不足未验证，不得据此声称大页面已通过。

## 8. 已知限制

- CPU 单页耗时与分辨率、页面复杂度强相关：A5（800x1100）合成页 server 档 + 公式/表格实测约 **98s**（`LIVEBOOK_OCR_CPU_THREADS=4`、MKLDNN 关闭）。生产可用 GPU 版 PaddlePaddle 替换镜像基础层，接口不变。
- 内存是硬门槛：加载+推理峰值实测 **6.43GiB**（A5 页），A4/150DPI 在本机 7.39GB VM 上被 OOM 杀死；Compose 上限 8192M，建议机器空闲内存 ≥ 12GB。内存不足时容器直接退出（exit 137），不是接口错误。内存受限可选 mobile 档（`LIVEBOOK_OCR_DET_MODEL`/`LIVEBOOK_OCR_REC_MODEL`）或关闭公式/表格。
- 表格/公式区块不返回识别置信度（PP-StructureV3 不为这两类区块输出分数），Java 侧统一按需校对处理，不能当作“已可信”。
- 代码缩进、特殊符号、复杂表格、公式的识别质量需要用真实扫描技术书验收；在用户提供代表性样书前，只能声称“已接入 OCR 流程”，不能声称识别准确。
- 服务不做页面渲染与 DPI 选择，调用方渲染质量直接决定识别上限（建议 ≥ 200 DPI）。
