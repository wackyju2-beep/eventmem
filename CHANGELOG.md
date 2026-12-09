# 更新日志

## [0.6.3] - 2026-12-10

### 新增

- 文本向量兼容层：`embedding` 策略支持本地 ONNX（任意句向量模型、目录 manifest、动态输入输出、原生维度 `dim: 0`、pooling/前缀/normalize 可配）与 OpenAI 兼容 `/v1/embeddings`（含 llama.cpp `/embedding`），编码器签名与 `meta.embed_signature`/`embed_dim` 守卫、`models reembed` 与 `POST /api/embed/reembed` 重算全库向量。
- 关系判别兼容层：新增 `llama-logprobs`、`openai-logprobs`、`chat-json` 三种协议，pack 支持 `endpoint_path`/`prompt_style`/`chat_wrapper`/`read_twice`/`temperature`/`top_logprobs` 等可选字段；`knowline` 提示词与官方 `PelaAI/KnowLine-4B-Gen5.5` 渲染器逐字节一致。

### 改进

- 判别协议与 pack 字段全部向后兼容，旧 pack 与旧库无需迁移即可继续使用；SQLite schema 仍为 v12。
- 新增 `examples/backends/knowline-llama-logprobs` 与 `ollama-chat-json` 示例，补充向量与判别兼容层测试。
- `/api/health` 的向量兼容性探测加 30 秒缓存（与 `capabilities` 一致），配置保存、重算向量与模型安装后立即失效。

### 修复

- CI（仅安装 PyYAML）下 `tests/test_embed_compat.py` 顶层 `import numpy` 直接失败；改为可选导入，两个 ONNX 用例在无 numpy 时跳过，其余用例改走纯 Python 路径。

## [0.6.2] - 2026-12-09

- 新安装默认按需运行，空闲 10 分钟后关停。已有开机自启保持常驻；可显式启用或移除自启。
- DSH 与 Hermes 可共用本机服务，控制台可以查看运行模式并手动停止服务。
- 六步指南在空白的偏好、项目和星图中显示只读示例。示例不写入记忆，关闭指南即消失。

## [0.6.0] - 2026-12-09

### 新增

- 支持编辑常驻用户偏好和项目档案，并配置记忆预算。
- 支持项目路由拒识门槛与词法匹配、回合末候选归类，以及显式 `unfiled` 解除会话项目绑定。
- DSH 与 Hermes 适配器能力对齐，包括 `front_update` 和 `evt_add` 的 `links`。

### 改进

- 统一 Windows 和 Mint 双端源码树，以 Windows 仓库为源码权威。
- 优化星图交互、视觉效果与批量删除；调度卡片按运行模式展示所需字段。
- 增加项目质心与向量的 LRU 缓存，优化召回；更新中英文 README 和截图。

### 修复

- 修复 Windows daemon 单实例锁，避免多个实例同时占用同一数据库。
- 修复 Hermes 自动抽取继承已归档会话项目的问题；补充双端项目路由测试和 CI 检查。
