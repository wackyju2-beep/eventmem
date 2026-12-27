/* eventmem GUI — vanilla on purpose: one static page, no build step, no npm.
   Everything here is a thin wrapper over the daemon's /api/* routes. */

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mb = (n) => (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + " MB";
const gb = (n) => (n / 1e9).toFixed(2) + " GB";
const dur = (s) => (s == null ? "—" : s < 90 ? Math.round(s) + "s"
  : s < 5400 ? (s / 60).toFixed(0) + "min" : (s / 3600).toFixed(1) + "h");

/* Momentary button feedback: spinner while busy, elastic "saved" pop on success. */
function liquidState(btn, state, label) {
  if (!btn) return;
  clearTimeout(btn._liquidTimer);
  if (!state) {
    delete btn.dataset.state;
    btn.removeAttribute("data-running");
    btn.removeAttribute("aria-busy");
    btn.removeAttribute("data-done-label");
    return;
  }
  btn.dataset.state = state;
  if (state === "busy") {
    btn.setAttribute("data-running", "");
    btn.setAttribute("aria-busy", "true");
    btn.removeAttribute("data-done-label");
    return;
  }
  btn.removeAttribute("data-running");
  btn.removeAttribute("aria-busy");
  btn.setAttribute("data-done-label", label || "✓");
  btn._liquidTimer = setTimeout(() => {
    if (btn.dataset.state === "done") liquidState(btn, "");
  }, 1500);
}

function positionNavPill(animate = true) {
  const pill = $("nav-pill");
  const nav = pill && pill.parentElement;
  if (!pill || !nav) return;
  const active = nav.querySelector('button[data-tab].on');
  if (!active) return;
  const first = !pill.hasAttribute("data-ready");
  const navRect = nav.getBoundingClientRect ? nav.getBoundingClientRect() : { left: 0 };
  const rect = active.getBoundingClientRect ? active.getBoundingClientRect() : null;
  const width = rect && rect.width ? rect.width : active.offsetWidth || 0;
  const left = rect && rect.width ? rect.left - navRect.left : active.offsetLeft || 0;
  pill.style.width = width + "px";
  pill.style.transform = `translate3d(${left}px, 0, 0)`;
  if (first || !animate) {
    pill.style.transition = "none";
    pill.setAttribute("data-ready", "");
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => { pill.style.transition = ""; });
    } else {
      pill.style.transition = "";
    }
  } else {
    pill.setAttribute("data-ready", "");
  }
}

let uiLang = "zh";
let manualLangOverride = false;
let promptLang = "zh";
try {
  const qsLang = new URLSearchParams(window.location.search || "").get("lang");
  if (qsLang && /^en/i.test(qsLang)) {
    uiLang = "en";
    manualLangOverride = true;
  } else if (qsLang && /^zh/i.test(qsLang)) {
    uiLang = "zh";
    manualLangOverride = true;
  }
} catch { /* ignore invalid search */ }

const isEn = () => uiLang === "en";
const t = (zh, en) => (isEn() && en !== undefined ? en : zh);
const when = (ts) => (ts ? new Date(ts * 1000).toLocaleString(isEn() ? "en-US" : "zh-CN", { hour12: false }) : "—");

const UI_EN = {
  "概览": "Overview",
  "档案": "Archive",
  "星图": "Star Chart",
  "引擎": "Engine",
  "后端": "Backends",
  "调度": "Schedule",
  "日志": "Logs",
  "指南": "Guide",
  "重启服务": "Restart service",
  "停止服务": "Stop service",
  "快速配置提示": "Quick setup notice",
  "前往模型快速配置": "Open model setup",
  "事件": "Events",
  "边 / 已判对": "Edges / pairs",
  "待判": "Pending",
  "回合记忆抽取失败": "Turn memory extraction failures",
  "清除": "Clear",
  "这些回合没有写进任何记忆：抽取模型没给出可用的 0–3 条事件，系统不会再用机械摘要兜底。修好模型后点「清除」。":
    "No memory was written for these turns because the extractor returned no usable events. Fix the extractor model and click Clear.",
  "kind 分布": "Kind distribution",
  "项目（按事件数）": "Projects (by event count)",
  "最近几轮 pass": "Recent passes",
  "一轮 pass 只处理游标之后的积压事件；一对判定约 6–12 秒（CPU 小主机）。":
    "Each pass evaluates backlogged events after the cursor; each pair typically takes 6–12s on a small CPU host.",
  "连边数据": "Edge ledger",
  "清空会删掉全部边和「判过的对」并把游标归零：下一轮 pass 从最早的事件重新判。只删边没用——判过的对留在已判记录里，重跑会全部跳过。":
    "Clearing deletes all edges and evaluated-pair records and resets the cursor so the next pass re-judges from the earliest event.",
  "清空连边并重跑": "Clear edges & re-run",
  "后端链路": "Backend chain",
  "+ 新建后端": "+ New backend",
  "+ 下载 / 管理模型": "+ Download / manage models",
  "下载与运行时管理": "Downloads & runtime management",
  "常规": "Regular",
  "深度": "Deep",
  "设为常规": "Set regular",
  "设为深度": "Set deep",
  "取消深度": "Clear deep",
  "取消独立深度模型，改回沿用常规模型": "Clear dedicated deep model and follow regular",
  "其他可用模型": "Other available models",
  "管理": "Manage",
  "尚未配置梦境整理模型，请点击右上角「管理模型与端点」添加。": "No dreaming models configured yet. Click \"Manage models & endpoints\" to add one.",
  "已保存梦境模型配置": "Dreaming model updated",
  "尚未安装本地 GGUF 模型，请点击右上角按钮安装。": "No local GGUF models installed yet. Click the button above to install.",
  "禁用": "Disable",
  "启用": "Enable",
  "已禁用": "Disabled",
  "拖动调整优先级，靠上优先；空链路将使用默认单端点配置。": "Drag to reorder priority (top runs first); empty chain uses the default single endpoint.",
  "当前未启用任何后端节点，将使用默认单端点配置。": "No backend nodes enabled; using default single endpoint.",
  "链路顺序已保存（下一次 pass 生效）": "Chain order saved (applies on next pass)",
  "顺序即回退顺序：一轮开始时逐项探活，第一个活着的负责整轮。":
    "Order is fallback priority: each pass probes backends in order and uses the first live one.",
  "常驻偏好与画像": "Long-term preferences & profile",
  "常驻偏好": "Preferences",
  "会话活动": "Session activity",
  "删除": "Delete",
  "新增": "Add",
  "取消": "Cancel",
  "确认删除": "Confirm delete",
  "按事件聚合的近期会话时间范围与条数。": "Recent session time ranges and event counts derived from events.",
  "项目档案": "Project archive",
  "深度梦境整理": "Deep Dreaming",
  "取消本轮": "Cancel run",
  "开始 Deep Dreaming": "Run Deep Dreaming",
  "载入中…": "Loading…",
  "梦境整理配置": "Dreaming configuration",
  "启用 Incremental Dreaming": "Enable Incremental Dreaming",
  "新增变化阈值": "Events threshold",
  "空闲触发（分钟）": "Idle trigger (minutes)",
  "最长等待（小时）": "Max wait (hours)",
  "LLM 超时（秒）": "LLM timeout (s)",
  "模型名称": "Model",
  "温度": "Temperature",
  "Deep 模型调用上限": "Deep model call budget",
  "工具调用上限": "Tool call budget",
  "Deep 上下文预算（token）": "Deep context tokens",
  "单次输出上限（token）": "Max output tokens",
  "Deep 自定义补充提示词": "Deep custom prompt",
  "保存 Dreaming 配置": "Save Dreaming settings",
  "Dreaming 使用独立模型配置，不改变判边或抽取模型；保存后立即生效，无需重启。":
    "Dreaming uses its own model configuration and applies without restarting.",
  "认知条目与审核状态": "Claims & review state",
  "全部状态": "All states",
  "待验证": "Pending verification",
  "候选假设": "Candidate hypothesis",
  "待确认提案": "Proposed change",
  "人工确认": "Human confirmed",
  "深度验证": "Deep verified",
  "已脱离": "Detached",
  "查看详情": "Details",
  "确认": "Confirm",
  "恢复": "Restore",
  "暂无认知条目": "No claims yet",
  "证据与版本": "Evidence & versions",
  "核验结果": "Verification results",
  "修改提案": "Change proposals",
  "接受所选": "Accept selected",
  "接受全部": "Accept all",
  "拒绝所选": "Reject selected",
  "拒绝全部": "Reject all",
  "已选择": "selected",
  "基准版本": "Baseline",
  "差异": "Diff",
  "冲突": "Conflict",
  "核验已确认": "Verified",
  "核验被否定": "Refuted",
  "需更多证据": "Needs more evidence",
  "历史版本": "Versions",
  "关联事件": "Evidence events",
  "操作记录": "Change log",
  "Incremental 队列": "Incremental queue",
  "最近运行": "Recent runs",
  "暂无待处理变化": "No pending changes",
  "待处理变化": "Pending changes",
  "游标": "Cursor",
  "最早等待": "Oldest wait",
  "触发条件": "Trigger",
  "当前无项目或变更": "No projects or changes yet",
  "刷新": "Refresh",
  "项目筛选": "Project filter",
  "关系筛选": "Relation filter",
  "检索或 #编号": "Search or #id",
  "检索": "Search",
  "重置视角": "Reset view",
  "模型与运行时": "Models & Runtime",
  "打开模型配置": "Open model setup",
  "收起模型配置": "Hide model setup",
  "配置后端链路": "Configure backend chain",
  "语义搜索模型": "Semantic search model",
  "关系判边与后端链路": "Relation judging & backend chain",
  "本地运行时": "Local runtime",
  "模型安装与高级配置": "Model setup & advanced options",
  "模型快速配置": "Model quick setup",
  "Qwen3-0.6B ONNX 语义搜索模型": "Qwen3-0.6B ONNX semantic search model",
  "记忆连边（关系判断）": "Memory edges (relation judging)",
  "下载来源": "Download source",
  "自定义镜像地址": "Custom mirror URL",
  "安装方案说明：": "Installation options:",
  "请升级后台服务以启用一键安装。": "Upgrade the background service to enable one-click installation.",
  "一键安装 Qwen3-0.6B Embedding": "Install Qwen3-0.6B Embedding",
  "已安装 Qwen3-0.6B Embedding": "Qwen3-0.6B Embedding installed",
  "一键安装 Lev (Q4_K_M) 判别模型": "Install Lev (Q4_K_M) Judge Model",
  "一键安装本地判别模型": "Install Local Judge Model",
  "本地判别模型与运行时": "Local judge model & runtime",
  "已装本地判别模型": "Installed local judge models",
  "只装语义搜索模型": "Install Search Model Only",
  "运行时": "Runtime",
  "已装模型": "Installed models",
  "极客 / 高级选项（自定义仓库与量化、运行时地址、独立安装）":
    "Advanced options (custom repo/quant, runtime URL, standalone install)",
  "后端名": "Backend name",
  "量化": "Quantization",
  "自定义 llama.cpp 下载地址（留空则按硬件自动匹配）":
    "Custom llama.cpp download URL (leave blank for automatic hardware match)",
  "装完自动启用": "Enable automatically",
  "跳过 llama.cpp（我已经有）": "Skip llama.cpp (already installed)",
  "覆盖已有配置": "Overwrite existing configuration",
  "仅下载/更新 llama.cpp": "Download / update llama.cpp only",
  "安装模型并生成配置": "Install model & create config",
  "链路顺序": "Chain order",
  "加到末尾": "Append to end",
  "保存链路": "Save chain",
  "顺序即回退顺序：空链路将仅使用默认单端点配置。":
    "Order is fallback order; an empty chain uses only the default single endpoint.",
  "新建后端": "New backend",
  "外部服务模板": "External service template",
  "手写配置文件": "Manual YAML config",
  "服务模板": "Service template",
  "后端名称": "Backend name",
  "服务地址": "Service URL",
  "模型名称": "Model name",
  "API Key 环境变量（本地服务可留空）": "API key env var (optional for local services)",
  "API Key 环境变量": "API key environment variable",
  "创建后端": "Create backend",
  "按模板生成服务配置；勾选自动启用后会将其加入后端链路。":
    "Generates a backend configuration from the template and enables it in the chain if checked.",
  "配置文本（可先修改再保存）": "Configuration text (edit before saving)",
  "创建": "Create",
  "创建后还要把它加进链路，再重启服务才会自动拉起本地进程。":
    "After creating it, add it to the chain and restart the service if it manages a local process.",
  "自动运行": "Automatic run",
  "时间（HH:MM，每天/每周）": "Time (HH:MM, daily/weekly)",
  "星期（仅每周）": "Weekday (weekly only)",
  "本进程日志（最近 400 条）": "Process logs (last 400 lines)",
  "自动刷新": "Auto-refresh",
  "重启 eventmem 服务？服务将短暂不可用，正在进行的任务会先结束。":
    "Restart the eventmem service? It will be briefly unavailable while in-flight work finishes.",
  "停止 eventmem 服务？服务会先处理完正在进行的工作，然后退出，且不会自动重新启动。":
    "Stop the eventmem service? In-flight work will finish first, then the service exits and will not restart automatically.",
  "服务已停止": "Service stopped",
  "梦境": "Dreaming",
  "设置": "Settings",
  "用户偏好": "User preferences",
  "项目记忆": "Project memory",
  "记忆脉搏": "Memory pulse",
  "事件、判边与最近几轮梦境整理的实时概况":
    "Live overview of events, edge judging and recent Dreaming runs",
  "分布、最近记录与连边数据": "Distributions, recent records and edge data",
  "模型在后台整理零散记忆，产出的认知条目由你审核后生效。":
    "The model organizes scattered memories in the background; produced insight items take effect after your review.",
  "整理设置": "Organize settings",
  "开始深度整理": "Start deep organize",
  "重试": "Retry",
  "待审核": "Pending review",
  "全部项目": "All projects",
  "整理记录": "Run history",
  "点击任意一条查看详情、审阅或恢复":
    "Click any item to view details, review or restore",
  "运行与配置": "Service & configuration",
  "实时日志": "Live logs",
  "设置保存后立即生效，无需重启服务":
    "Settings take effect immediately after saving; no restart needed.",
  "服务与调度": "Service and schedule",
  "立即处理一轮": "Run one pass now",
  "暂停全部判断": "Pause all judging",
  "模型与后端": "Models and backends",
  "本地运行时与模型管理": "Local runtime & models",
  "关系判边": "Relation judging",
  "已安装后端与本地模型": "Installed backends and local models",
  "本地运行时与模型管理（高级）": "Local runtime & models (advanced)",
  "梦境整理": "Dreaming",
  "模型名": "Model name",
  "高级选项": "Advanced options",
  "接口路径": "API path",
  "触发阈值（新增事件数）": "Trigger threshold (new events)",
  "超时（秒）": "Timeout (s)",
  "单次模型调用上限": "Max model calls per pass",
  "单次工具调用上限": "Max tool calls per pass",
  "上下文预算（token）": "Context budget (tokens)",
  "自定义补充提示词（可选）": "Custom extra prompt (optional)",
  "保存梦境整理配置": "Save Dreaming settings",
  "梦境整理使用独立模型配置，不改变判边或抽取模型；保存后立即生效，无需重启。":
    "Dreaming uses a separate model config and does not change the edge-judging or extraction model; changes apply immediately after saving, no restart needed.",
  "记忆预算": "Memory budget",
  "控制每次注入对话的长期记忆规模":
    "Controls how much long-term memory is injected into each conversation",
  "用户偏好字符预算": "User preference character budget",
  "注入 token 预算": "Injected token budget",
  "决策骨架字符预算": "Decision skeleton character budget",
  "项目上下文预算": "Project context budget",
  "保存记忆预算": "Save memory budget",
  "模型只读探索指定范围，输出建议后按安全规则自动应用，其余进入待审核。":
    "The model explores the selected scope read-only, applies suggestions that pass safety rules, and sends the rest to pending review.",
  "项目范围": "Project scope",
  "整理范围": "Scope",
  "开始时间": "Started",
  "结束时间": "Finished",
  "补充说明（可选）": "Note (optional)",
  "高级选项（预算与权限）": "Advanced options (budget and permissions)",
  "模型调用上限": "Max model calls",
  "允许修改全局偏好": "Allow editing global preferences",
  "允许只读跨项目": "Allow read-only cross-project access",
  "允许修改当前项目": "Allow editing current project",
  "估算范围": "Estimated scope",
  "当前生效模型": "Active model",
  "思考强度": "Reasoning effort",
  "自定义思考强度": "Custom reasoning effort",
  "深度整理模型": "Deep organize model",
  "深度整理思考强度": "Deep organize reasoning effort",
  "自定义深度整理思考强度": "Custom deep reasoning effort",
  "未配置端点时，直接填写兼容接口信息；也可通过「管理模型与端点」添加后选择模型。":
    "With no providers configured, fill in the compatible API below; or add one via “Manage models & endpoints” and pick a model.",
  "协议": "Protocol",
  "管理模型与端点": "Manage models & endpoints",
  "当前使用端点配置：接口路径、超时与温度由所选端点管理。":
    "Using an endpoint: path, timeout, and temperature are managed by the selected endpoint.",
  "本次模型": "Model for this run",
  "本次思考强度": "Reasoning effort for this run",
  "自定义本次思考强度": "Custom reasoning effort for this run",
  "端点列表": "Endpoints",
  "新增端点": "Add endpoint",
  "名称": "Name",
  "API key": "API key",
  "API key 环境变量": "API key environment variable",
  "模型列表": "Models",
  "添加": "Add",
  "获取模型列表": "Fetch model list",
  "删除端点": "Delete endpoint",
  "测试连接": "Test connection",
  "保存端点": "Save endpoint",
  "端点统一保存接口、密钥与模型列表；保存后可在设置与深度整理中直接选择模型。":
    "Endpoints store the endpoint, key, and model list together; after saving, pick their models in Settings and Deep organize.",
  "整理新增": "Organize new",
  "待确认 / 待决定": "Open / undecided",
  "已驳回": "Rejected",
  "在这里确认或恢复条目；点「开始深度整理」按项目做一次彻底梳理，点「整理设置」配置模型。":
    "Confirm or restore entries here; choose “Start Deep Dreaming” for a deep pass on one project, or “Organize settings” to configure the model.",
  "记忆维护": "Memory maintenance",
  "清理抽取失败的回合记录，或清空连边与判定后重跑；不影响已保存的事件与档案。":
    "Clear turn records whose extraction failed, or clear edges and decisions to re-run; saved events and archives are unaffected.",
  "这些回合没有写进任何记忆。修好抽取模型后点「清除」。":
    "These turns wrote no memories. Fix the extractor model, then click Clear.",
  "清空全部边和已判对，游标归零；下一轮会从头重判。":
    "Clear all edges and judged pairs; the cursor resets so the next pass re-judges from scratch.",
  "接口路径、超时、温度与上下文/输出预算由模型提供方统一管理；请在「管理模型与端点」的高级配置中调整。":
    "Endpoint path, timeout, temperature and context/output budgets are managed by the model endpoint; adjust them under Advanced in Manage models & endpoints.",
  "每个端点保存接口、密钥与模型列表；保存后可在设置与深度整理中直接选择模型。":
    "Each endpoint stores its API, key and model list; once saved you can pick its models directly in Settings and Deep Dreaming.",
  "清除已保存密钥": "Clear saved key",
  "默认思考强度": "Default reasoning effort",
  "上下文 token": "Context tokens",
  "最大输出 token": "Max output tokens",
  "高级配置": "Advanced configuration",
  "接口路径、超时与温度请直接填写；extra_body 仅用于透传额外 JSON 参数，留空即 {}。":
    "Enter the API path, timeout and temperature directly; use extra_body only to pass through extra JSON parameters (blank means {}).",
  "额外请求参数 extra_body（可选 JSON）": "Extra request parameters extra_body (optional JSON)",
  "高级调优与维护": "Advanced tuning & maintenance",
  "调度与策略": "Schedule & policy",
  "维护与重建": "Maintenance & rebuild",
  "外观": "Appearance",
  "通用与外观": "General & Appearance",
  "语言": "Language",
  "面板语言": "Panel language",
  "提示词语言": "Prompt language",
  "控制控制台界面与星图面板的显示语言。":
    "Controls the display language of the console and star chart UI.",
  "控制记忆召回注入、关系判边与工具描述的提示词语言（新会话或刷新 MCP 后生效于工具定义）。":
    "Controls the language of recall injection, relation judging, and tool prompts (tool definitions update on a new session or MCP refresh).",
  "面板语言已更新": "Panel language updated",
  "提示词语言已更新": "Prompt language updated",
  "高级调优": "Advanced tuning",
  "Embedding": "Embedding",
  "重算全部向量": "Re-embed all vectors",
  "清空连边并立即重跑": "Clear edges & re-run now",
  "更换模型后可重算全部向量或清空连边并立即重跑；不影响已保存的事件与档案。":
    "After changing models, re-embed all vectors or clear edges and immediately re-run; saved events and archive entries stay intact.",
  "用当前 Embedding 模型重新编码全部事件向量（后台运行，不影响服务）。":
    "Re-encode all event vectors using the current Embedding model (runs in the background).",
  "清空全部边和已判对，游标归零，并立即启动一轮重判。":
    "Clear all edges and judged pairs, reset the cursor, and start a fresh pass immediately.",
  "主题配色": "Theme palette",
  "暗黑（Obsidian）": "Dark (Obsidian)",
  "浅色（Paper）": "Light (Paper)",
  "更多自定义主题色配置将在后续版本开放。":
    "More custom accent and theme color options will be added in a future release.",
  "自动整理的结果会先直接生效，不满意可随时在「待审核」里驳回撤回或让模型重改；深度整理会先生成提案，由你确认后再写入。":
    "Auto-organized changes take effect immediately. If you are not happy with them, reject them in Review to withdraw them or ask the model to revise; Deep Dreaming creates proposals that are written only after you confirm.",
  "支持确认、驳回；点「详情」可查看版本、修改或恢复条目。点「开始深度整理」按项目做一次彻底梳理，点「整理设置」配置模型。":
    "Confirm or reject entries; open Details to view versions, revise, or restore them. Choose “Start deep organize” for a full pass on one project, or “Organize settings” to configure the model.",
};

const KIND_EN = {
  "决定": "Decision",
  "尝试": "Attempt",
  "结果": "Result",
  "变更": "Change",
  "教训": "Lesson",
};
const REL_EN = {
  "改变": "Changes",
  "否定": "Negates",
  "重复": "Repeats",
  "因为": "Because",
  "细化": "Refines",
};
const kindLabel = (k) => (isEn() ? (KIND_EN[k] || k) : k);
const relLabel = (r) => (isEn() ? (REL_EN[r] || r) : r);

let toastTimer = null;
function toast(msg, kind = "") {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "toast on " + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = "toast"; }, kind === "err" ? 8000 : 3500);
}

function authToken() {
  try { return sessionStorage.getItem("eventmem.token") || ""; } catch { return ""; }
}

async function api(path, body, retried = false) {
  // Relative on purpose: the page is served at "/" by the daemon and at
  // "/api/plugins/eventmem-gui/" when the dashboard proxies it, and a relative fetch is the
  // only spelling that works for both without a build-time base URL.
  const url = String(path).replace(/^\//, "");
  const headers = { "Content-Type": "application/json" };
  const token = authToken();
  if (token) headers.Authorization = "Bearer " + token;
  const opts = { headers };
  if (body !== undefined) { opts.method = "POST"; opts.body = JSON.stringify(body); }
  const res = await fetch(url, opts);
  let data = {};
  try { data = await res.json(); } catch { data = { error: res.statusText }; }
  if (res.status === 401 && !retried) {
    const entered = window.prompt(t("eventmem 后台令牌（保存在当前标签页）", "eventmem daemon token (kept for this tab)"));
    if (entered && entered.trim()) {
      try { sessionStorage.setItem("eventmem.token", entered.trim()); } catch { /* private mode */ }
      return api(path, body, true);
    }
  }
  if (!res.ok) {
    const err = new Error(data.error || ("HTTP " + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ------------------------------------------------------------------ tabs */

const TABS = ["archive", "graph", "dreaming", "settings"];
let activeTab = "archive";
let settingsSubTab = "models";
let modelsSubTab = "embed";
const LEGACY_TAB_ALIASES = {
  overview: "archive",
  dream: "dreaming",
  engine: "settings",
  backends: "settings",
  schedule: "settings",
  logs: "settings",
  models: "settings",
};

function isModelsPanelOpen() {
  return Boolean($("models-panel-details")?.open || $("models-panel-inner")?.classList.contains("on"));
}

function syncModelsPanelChrome() {
  const details = $("models-panel-details");
  const inner = $("models-panel-inner");
  const open = Boolean(details?.open);
  if (inner) inner.classList.toggle("on", open);
  const btn = $("engine-open-models-btn");
  if (btn) {
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.textContent = open ? t("收起本地运行时与模型管理", "Hide local runtime & models") : t("本地运行时与模型管理", "Local runtime & models");
  }
}

function setModelsPanelOpen(open, { scroll = false, focus = false } = {}) {
  const details = $("models-panel-details");
  const inner = $("models-panel-inner");
  if (details) details.open = Boolean(open);
  if (inner) inner.classList.toggle("on", Boolean(open));
  syncModelsPanelChrome();
  if (open) {
    refreshModels().catch((e) => toast(e.message, "err"));
    if (scroll && details && typeof details.scrollIntoView === "function") {
      try { details.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch { details.scrollIntoView(); }
    }
    if (focus) {
      const target = ($("qs-btn-decision") && !$("qs-btn-decision").disabled)
        ? $("qs-btn-decision")
        : ($("qs-mirror") || $("models-panel-summary") || details);
      if (target && typeof target.focus === "function") target.focus();
    }
  }
}

function applyModelsSubtab(name) {
  modelsSubTab = ["embed", "decision", "dreaming"].includes(name) ? name : "embed";
  for (const key of ["embed", "decision", "dreaming"]) {
    const pane = $(`models-pane-${key}`);
    if (pane) pane.hidden = modelsSubTab !== key;
  }
  document.querySelectorAll("[data-models-tab]").forEach((b) => {
    const on = b.dataset.modelsTab === modelsSubTab;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
}

function applySettingsSubtab(name) {
  const normalized = name === "runtime" ? "models" : name;
  settingsSubTab = ["models", "schedule", "maintenance", "appearance", "logs"].includes(normalized)
    ? normalized
    : "models";
  for (const key of ["models", "schedule", "maintenance", "appearance", "logs"]) {
    const pane = $(`settings-${key}-pane`);
    if (pane) pane.hidden = settingsSubTab !== key;
  }
  document.querySelectorAll("[data-settings-tab]").forEach((b) => {
    const on = b.dataset.settingsTab === settingsSubTab;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  if (settingsSubTab === "logs") refreshLogs().catch((e) => toast(e.message, "err"));
  if (settingsSubTab === "maintenance" && activeTab === "settings") refreshBackfillStatus();
}

let lensTimer = 0;
function showTab(name, opts = {}) {
  const requested = String(name || "");
  const isModelsAlias = requested === "models";
  const target = TABS.includes(requested) ? requested : (LEGACY_TAB_ALIASES[requested] || "archive");
  const previous = activeTab;
  const prevSec = $("tab-" + previous);
  const nextSec = $("tab-" + target);
  activeTab = target;
  for (const tab of TABS) {
    const sec = $("tab-" + tab);
    if (sec) sec.classList.toggle("on", tab === target);
    const navBtn = document.querySelector(`nav button[data-tab="${tab}"]`);
    if (navBtn) navBtn.classList.toggle("on", tab === target);
  }
  document.querySelectorAll("section.lens-leave, section.lens-enter").forEach((sec) => {
    sec.classList.remove("lens-leave", "lens-enter");
    sec.removeAttribute("data-transition");
  });
  if (opts.lens && previous !== target && prevSec && nextSec) {
    clearTimeout(lensTimer);
    prevSec.classList.add("lens-leave");
    prevSec.dataset.transition = "lens";
    nextSec.classList.add("lens-enter");
    nextSec.dataset.transition = "lens";
    lensTimer = setTimeout(() => {
      prevSec.classList.remove("lens-leave");
      nextSec.classList.remove("lens-enter");
      prevSec.removeAttribute("data-transition");
      nextSec.removeAttribute("data-transition");
    }, 300);
  }
  if (nextSec) {
    Array.from(nextSec.querySelectorAll(".card"))
      .slice(0, 6)
      .forEach((el, i) => el.style.setProperty("--ems-n", String(i)));
  }
  if (target === "settings") {
    const sub = requested === "logs" ? "logs"
      : requested === "schedule" ? "schedule"
      : requested === "backends" ? "models"
      : "models";
    applySettingsSubtab(sub);
    if (requested === "backends") applyModelsSubtab("decision");
    else if (isModelsAlias) applyModelsSubtab("embed");
  }
  if (!(target === "settings" && (settingsSubTab === "maintenance" || settingsSubTab === "schedule"))) {
    backfillGeneration++;
    clearTimeout(backfillTimer);
    backfillTimer = null;
  }
  if (isModelsAlias) {
    setModelsPanelOpen(true);
    location.hash = "settings";
  } else if (target === "dreaming") {
    location.hash = "dreaming";
  } else {
    location.hash = target;
  }
  positionNavPill();
  if (target !== "dreaming") hideDreamIncrementalNotice();
  refresh(target);
}

function refresh(name) {
  const fn = {
    archive: refreshArchive,
    graph: refreshGraph,
    dreaming: refreshDreaming,
    settings: refreshSettings,
  }[name];
  if (fn) fn().catch((e) => toast(e.message, "err"));
}

async function refreshSettings() {
  await Promise.all([
    refreshModels().catch((e) => toast(e.message, "err")),
    refreshBackends().catch((e) => toast(e.message, "err")),
    refreshSchedule().catch((e) => toast(e.message, "err")),
    refreshOverview().catch((e) => toast(e.message, "err")),
  ]);
  if (settingsSubTab === "logs") refreshLogs().catch((e) => toast(e.message, "err"));
}

document.querySelectorAll("nav button").forEach((b) => {
  b.onclick = () => showTab(b.dataset.tab);
});
document.querySelectorAll("[data-settings-tab]").forEach((b) => {
  b.onclick = () => {
    applySettingsSubtab(b.dataset.settingsTab);
    if ((b.dataset.settingsTab === "maintenance" || b.dataset.settingsTab === "schedule") && activeTab === "settings") {
      refreshSchedule().catch((e) => toast(e.message, "err"));
      if (b.dataset.settingsTab === "maintenance") refreshBackfillStatus();
    }
  };
});
document.querySelectorAll("[data-models-tab]").forEach((b) => {
  b.onclick = () => applyModelsSubtab(b.dataset.modelsTab);
});

const UI_THEME_KEY = "eventmem.ui.theme";
function applyUiTheme(theme) {
  const next = theme === "paper" ? "paper" : "obsidian";
  document.documentElement.setAttribute("data-em-theme", next === "paper" ? "light" : "dark");
  document.querySelectorAll("[data-ui-theme]").forEach((b) => {
    b.classList.toggle("on", b.dataset.uiTheme === next);
  });
  try { localStorage.setItem(UI_THEME_KEY, next); } catch { /* ignore */ }
}
document.querySelectorAll("[data-ui-theme]").forEach((b) => {
  b.onclick = () => applyUiTheme(b.dataset.uiTheme);
});
try { applyUiTheme(localStorage.getItem(UI_THEME_KEY) || "obsidian"); } catch { applyUiTheme("obsidian"); }

if ($("models-panel-details")) {
  $("models-panel-details").addEventListener("toggle", () => {
    syncModelsPanelChrome();
    if ($("models-panel-details").open) refreshModels().catch((e) => toast(e.message, "err"));
  });
}
if ($("engine-open-models-btn")) {
  $("engine-open-models-btn").onclick = () => {
    const next = !isModelsPanelOpen();
    setModelsPanelOpen(next, { scroll: next, focus: next });
  };
}
if ($("backends-new-toggle")) {
  $("backends-new-toggle").onclick = () => {
    const details = $("backends-new-details");
    if (!details) return;
    details.open = true;
    try { details.scrollIntoView({ behavior: "smooth", block: "center" }); } catch { if (details.scrollIntoView) details.scrollIntoView(); }
  };
}

/* ------------------------------------------------------------------ health */

let restartPending = null;
let restartTimer = null;
let shutdownPending = false;
let shutdownRequested = false;
let shutdownInstanceId = null;
let sawShutdownOffline = false;
let lastHealthData = null;
let lastStatusData = null;

function formatLifecycle(lifecycle, en) {
  if (!lifecycle || typeof lifecycle !== "object") return "";
  const mode = lifecycle.mode;
  if (mode === "persistent" || mode === "always-on") {
    return en ? "Always-on" : "常驻运行";
  }
  if (mode === "on-demand") {
    const secs = Number(lifecycle.idle_timeout ?? lifecycle.idleTimeout);
    if (!Number.isFinite(secs) || secs <= 0) return en ? "On-demand" : "按需运行";
    const rounded = Math.round(secs);
    if (rounded % 60 === 0) {
      const mins = rounded / 60;
      return en ? `On-demand (sleeps after ${mins} min idle)` : `按需运行（空闲 ${mins} 分钟后自动休眠）`;
    }
    return en ? `On-demand (sleeps after ${rounded} sec idle)` : `按需运行（空闲 ${rounded} 秒后自动休眠）`;
  }
  return "";
}

function renderEngineLifecycle(stData, healthData) {
  const badge = $("engine-lifecycle-badge");
  if (!badge) return;
  const lc = stData?.lifecycle || healthData?.lifecycle;
  const text = formatLifecycle(lc, isEn());
  if (text) {
    badge.textContent = text;
    badge.hidden = false;
    badge.dataset.lifecycle = lc.mode;
  } else {
    badge.textContent = "";
    badge.hidden = true;
    delete badge.dataset.lifecycle;
  }
}

function setRestartStatus(text) {
  const el = $("restart-status");
  if (!el) return;
  el.textContent = text || "";
  el.style.display = text ? "" : "none";
}

function finishRestart(text) {
  restartPending = null;
  clearTimeout(restartTimer);
  restartTimer = null;
  if ($("restart")) $("restart").disabled = Boolean(shutdownPending);
  if ($("shutdown")) $("shutdown").disabled = Boolean(shutdownPending);
  setRestartStatus(text);
}

async function refreshHealth() {
  try {
    const h = await api("/api/health");
    lastHealthData = h;
    $("health").textContent = shutdownRequested
      ? t("服务已停止", "Service stopped")
      : "ok · schema " + h.schema + " · pid " + h.pid;
    $("health").className = shutdownRequested ? "pill bad" : "pill ok";
    $("db").textContent = h.db;
    $("restart").disabled = Boolean(restartPending || shutdownPending || shutdownRequested);
    if ($("shutdown")) $("shutdown").disabled = Boolean(restartPending || shutdownPending || shutdownRequested);
    if ($("settings-link-status")) {
      $("settings-link-status").textContent = shutdownRequested
        ? t("服务已停止", "Service stopped")
        : t(`已连接 daemon · schema ${h.schema} · pid ${h.pid} · 数据库 ${h.db}`, `Connected · schema ${h.schema} · pid ${h.pid} · db ${h.db}`);
    }
    renderEngineLifecycle(lastStatusData, h);
    if (restartPending && h.instance_id && h.instance_id !== restartPending) {
      finishRestart(t("服务已重启", "Service restarted"));
      refresh("archive");
    }
    // Stop feedback clears only when a genuinely new process answers health.
    if (shutdownRequested && (shutdownInstanceId ? h.instance_id && h.instance_id !== shutdownInstanceId : sawShutdownOffline)) {
      shutdownRequested = false;
      shutdownInstanceId = null;
      sawShutdownOffline = false;
      setRestartStatus("");
      $("health").textContent = "ok · schema " + h.schema + " · pid " + h.pid;
      $("health").className = "pill ok";
      if ($("shutdown")) $("shutdown").disabled = Boolean(restartPending);
    }
  } catch {
    lastHealthData = null;
    if (shutdownRequested) sawShutdownOffline = true;
    renderEngineLifecycle(null, null);
    $("health").textContent = shutdownRequested
      ? t("服务已停止", "Service stopped")
      : t("daemon 不可达", "Service unreachable");
    $("health").className = "pill bad";
    $("restart").disabled = true;
    if ($("shutdown")) $("shutdown").disabled = true;
    if ($("settings-link-status")) {
      $("settings-link-status").textContent = shutdownRequested
        ? t("服务已停止", "Service stopped")
        : t("无法连接 daemon，请检查服务是否在运行。", "Cannot reach the daemon. Check that the service is running.");
    }
  }
}

$("restart").onclick = () => $("restart-modal").classList.add("on");
$("restart-cancel").onclick = () => $("restart-modal").classList.remove("on");
document.querySelector("#restart-modal").addEventListener("click", (e) => {
  if (e.target.id === "restart-modal") e.currentTarget.classList.remove("on");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    $("restart-modal")?.classList.remove("on");
    $("shutdown-modal")?.classList.remove("on");
    const archiveModal = $("archive-detail-modal");
    if (archiveModal && !archiveModal.hidden && archiveModal.classList.contains("on")) closeArchiveModal();
  }
});

if ($("shutdown")) {
  $("shutdown").onclick = () => $("shutdown-modal")?.classList.add("on");
}
if ($("shutdown-cancel")) {
  $("shutdown-cancel").onclick = () => $("shutdown-modal")?.classList.remove("on");
}
if ($("shutdown-modal")) {
  $("shutdown-modal").addEventListener("click", (e) => {
    if (e.target.id === "shutdown-modal") e.currentTarget.classList.remove("on");
  });
}
if ($("shutdown-ok")) {
  $("shutdown-ok").onclick = async () => {
    $("shutdown-modal")?.classList.remove("on");
    if (shutdownPending || shutdownRequested || restartPending) return;
    shutdownPending = true;
    if ($("shutdown")) $("shutdown").disabled = true;
    if ($("restart")) $("restart").disabled = true;
    setRestartStatus(t("正在请求停止服务…", "Requesting service stop…"));
    try {
      await api("/api/shutdown", {});
      restartPending = null;
      clearTimeout(restartTimer);
      restartTimer = null;
      shutdownRequested = true;
      shutdownInstanceId = lastHealthData?.instance_id || null;
      sawShutdownOffline = false;
      if ($("health")) {
        $("health").textContent = t("服务已停止", "Service stopped");
        $("health").className = "pill bad";
      }
      const doneMsg = t(
        "已请求停止服务：正在进行的工作会先处理完，然后退出。需要时重新打开 Agent 或启动 eventmem 即可恢复。",
        "Stop requested: in-flight work will finish first, then the service exits. Reopen the Agent or launch eventmem when you need it again."
      );
      setRestartStatus(doneMsg);
      toast(doneMsg, "ok");
    } catch (e) {
      shutdownRequested = false;
      shutdownInstanceId = null;
      sawShutdownOffline = false;
      const detail = String(e?.message || e || "");
      const errMsg = t("停止服务请求失败", "Stop service request failed") + (detail ? `: ${detail}` : "");
      setRestartStatus(errMsg);
      toast(errMsg, "err");
    } finally {
      shutdownPending = false;
      if ($("shutdown")) $("shutdown").disabled = Boolean(restartPending || shutdownRequested);
      if ($("restart")) $("restart").disabled = Boolean(restartPending || shutdownRequested);
    }
  };
}

$("restart-ok").onclick = async () => {
  $("restart-modal").classList.remove("on");
  if (restartPending) return;
  const btn = $("restart");
  btn.disabled = true;
  setRestartStatus(t("正在请求重启…", "Requesting restart…"));
  try {
    const h = await api("/api/health");
    if (!h.instance_id) throw new Error(t("当前服务未提供重启能力", "Restart is unavailable for this service"));
    restartPending = h.instance_id;
    await api("/api/restart", {});
    setRestartStatus(t("正在等待服务重启…", "Waiting for service restart…"));
  } catch (e) {
    const text = String(e.message || e);
    if (/unavailable|unsupported|503/i.test(text)) {
      finishRestart(text);
      return;
    }
    setRestartStatus(t("重启请求未完成，请检查服务状态。", "Restart request did not complete. Check service status.") + (text ? " " + text : ""));
  }
  if (!restartPending) return;
  restartTimer = setTimeout(() => {
    if (!restartPending) return;
    finishRestart(t("暂未确认服务重启，请检查服务状态。", "Restart not confirmed yet. Check service status."));
  }, 120000);
};

function paintPause(paused) {
  const btn = $("pause-toggle");
  if (!btn) return;
  btn.dataset.paused = paused ? "1" : "0";
  btn.textContent = paused ? t("继续判断", "Resume judging") : t("暂停全部判断", "Pause all judging");
  btn.title = t("暂停后不再自动开新一轮，直到点继续", "Pausing prevents new rounds until resumed");
  btn.classList.toggle("danger", !paused);
  btn.classList.toggle("primary", paused);
}

$("pause-toggle").onclick = async () => {
  const btn = $("pause-toggle");
  const want = btn.dataset.paused !== "1";
  btn.disabled = true;
  try {
    const r = await api("/api/pause", { paused: want });
    toast(want
      ? t("已暂停：这一轮停下后不再自动开新的一轮", "Paused: no new round starts after this one")
      : t("已继续：按调度恢复", "Resumed: schedule is active"), "ok");
    paintPause(Boolean(r.paused));
    refresh("archive");
  } catch (e) {
    toast(e.message, "err");
  } finally {
    btn.disabled = false;
  }
};

/* ------------------------------------------------------------------ overview */

let overviewDelay = 5000;

function setFlip(el, value) {
  if (!el) return;
  const text = value === null || value === undefined || value === "" ? "—" : String(value);
  if (el.dataset.flip === text) return;
  const before = el.dataset.flip || "";
  if (el._flipTimer) { clearTimeout(el._flipTimer); el._flipTimer = null; }
  el.dataset.flip = text;
  if (!before) {
    el.innerHTML = [...text]
      .map((ch) => `<span class="flip-cell"><span class="to">${esc(ch)}</span></span>`)
      .join("");
    return;
  }
  const width = Math.max(before.length, text.length);
  const a = before.padStart(width, " ");
  const b = text.padStart(width, " ");
  let html = "";
  for (let i = 0; i < width; i += 1) {
    if (b[i] === " ") continue;
    const changed = a[i] !== b[i] && a[i] !== " ";
    html += `<span class="flip-cell">${
      changed ? `<span class="out">${esc(a[i])}</span>` : ""
    }<span class="to${changed ? " on" : ""}">${esc(b[i])}</span></span>`;
  }
  el.innerHTML = html;
  el._flipTimer = window.setTimeout(() => {
    el._flipTimer = null;
    el.querySelectorAll(".flip-cell .out").forEach((node) => node.remove());
    el.querySelectorAll(".flip-cell .to.on").forEach((node) => node.classList.remove("on"));
  }, 460);
}

async function refreshOverview() {
  const [stats, status, config, models] = await Promise.all([
    api("/api/stats"), api("/api/status"), api("/api/config"), api("/api/models").catch(() => null)]);
  lastConfigData = config || lastConfigData;
  syncLanguageControls(lastConfigData);
  lastStatusData = status;
  renderEngineLifecycle(status, lastHealthData);
  if ($("health")) $("health").toggleAttribute("data-running", Boolean(status.live));
  overviewDelay = status.live ? 1500 : 5000;
  paintPause(Boolean(status.paused));

  setFlip($("n-events"), stats.events == null ? null : stats.events.toLocaleString("en-US"));
  $("n-newest").textContent = stats.newest ? t("最新 ", "Newest ") + when(stats.newest) : t("空库", "Empty DB");
  setFlip($("n-edges"), stats.edges == null ? null : stats.edges.toLocaleString("en-US"));
  $("n-pairs").textContent = isEn() ? `${stats.pairs ?? 0} pairs judged` : `${stats.pairs ?? 0} 对已判`;

  const cursor = status.cursor || {};
  const live = status.live || null;
  const planned = live && typeof live.pairs_planned === "number" ? live.pairs_planned : null;
  const left = live && planned !== null ? Math.max(0, planned - (live.pairs || 0)) : null;
  setFlip($("n-pending"), left == null ? null : left.toLocaleString("en-US"));
  $("n-pending-sub").textContent = live
    ? planned === null
      ? (live.events_total
          ? (isEn()
              ? `Event ${live.event_index || 0}/${live.events_total} · counting pairs…`
              : `第 ${live.event_index || 0}/${live.events_total} 个事件 · 正在数这一轮还要问多少对…`)
          : t("正在准备这一轮…", "Preparing pass…"))
      : (isEn()
          ? `Event ${live.event_index || 0}/${live.events_total} · ${live.pairs} pairs asked`
          : `第 ${live.event_index || 0}/${live.events_total} 个事件 · 已判 ${live.pairs} 对（预计）`)
    : cursor.behind == null
      ? t("无游标", "No cursor")
      : (isEn() ? `Idle · cursor behind ${cursor.events} events` : `空闲 · 游标落后 ${cursor.events} 个事件`);

  const kinds = stats.kinds || {};
  const total = Object.values(kinds).reduce((a, b) => a + b, 0) || 1;
  const max = Math.max(1, ...Object.values(kinds));
  $("kinds").querySelector("tbody").innerHTML = Object.keys(kinds).length
    ? Object.entries(kinds).map(([k, n]) => `<tr><td>${esc(kindLabel(k))}</td>
        <td style="width:55%"><div class="bar"><i style="width:${(n / max) * 100}%"></i></div></td>
        <td class="num">${n}</td><td class="num sub">${((n / total) * 100).toFixed(0)}%</td></tr>`).join("")
    : `<tr><td class="sub">${esc(t("还没有事件", "No events yet"))}</td></tr>`;

  $("projects").querySelector("tbody").innerHTML = (stats.projects || []).length
    ? stats.projects.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.events}</td>
        <td class="num sub">${when(p.last)}</td></tr>`).join("")
    : `<tr><td class="sub">${esc(t("还没有项目", "No projects yet"))}</td></tr>`;

  const runs = (status.runs || []).slice().reverse();
  $("runs").querySelector("tbody").innerHTML = runs.length
    ? runs.map((r) => `<tr><td class="sub">${when(r.ts)}</td>
        <td>${r.skipped ? esc(r.skipped) : esc(t("完成", "done"))}</td>
        <td class="num">${r.pairs ?? "—"}</td><td class="num">${r.edges ?? "—"}</td>
        <td class="sub">${esc(r.backend || "")}</td></tr>`).join("")
    : `<tr><td class="sub">${esc(t("这一进程还没跑过 pass", "No pass run in this process yet"))}</td></tr>`;

  const chain = (config.effective?.decision?.backends) || [];
  $("chain-overview").innerHTML = chain.length
    ? chain.map((n, i) => `<span class="item">${i + 1}. ${esc(n)}</span>`).join("")
    : `<span class="sub">${esc(t("空（使用默认单端点配置）", "Empty (single default endpoint)"))}</span>`;

  const banner = $("overview-setup-banner");
  if (banner) {
    const embMissing = models?.embedding && models.embedding.ready === false;
    const chainEmpty = chain.length === 0;
    banner.style.display = (embMissing || chainEmpty) ? "" : "none";
    const parts = [];
    if (embMissing) parts.push(t("语义搜索模型尚未就绪", "Semantic search model is not ready"));
    if (chainEmpty) parts.push(t("尚未启用记忆连边后端", "No memory-edge judge backend is enabled"));
    if ($("overview-setup-msg")) {
      $("overview-setup-msg").textContent = parts.length
        ? parts.join(isEn() ? "; " : "；") + t("。建议前往「设置」打开模型快速配置。", ". Open Settings → Model setup to configure.")
        : "";
    }
  }

  const failures = stats.failures || { count: 0, last: [] };
  const card = $("notice-card");
  card.style.display = failures.count ? "" : "none";
  if (failures.count) {
    $("notice-count").textContent = isEn() ? `(${failures.count})` : `（${failures.count} 次）`;
    $("notices").querySelector("tbody").innerHTML = (failures.last || []).map((r) => `<tr>
        <td class="sub">${when(r.ts)}</td>
        <td>${r.reason === "unparsable" ? esc(t("输出无法解析", "Unparsable output")) : esc(t("调用失败", "Call failed"))}</td>
        <td>${esc(r.detail || "—")}</td>
        <td class="sub">${esc((r.session || "—").slice(0, 10))}</td></tr>`).join("");
  }
}

$("notice-clear").onclick = async () => {
  try {
    const r = await api("/api/notices/clear", {});
    toast(isEn() ? `Cleared ${r.cleared ?? 0} notice(s)` : `已清除 ${r.cleared ?? 0} 条警告`, "ok");
    refresh("archive");
    refreshOverview().catch(() => {});
  } catch (e) {
    toast(e.message, "err");
  }
};

let reembedTimer = null;
function setReembedProgress(job) {
  const wrap = $("reembed-progress-wrap");
  const bar = $("reembed-progress-bar");
  const msg = $("reembed-msg");
  if (!msg) return;
  const done = Number(job?.done || 0);
  const total = Number(job?.total || 0);
  if (wrap && bar) {
    wrap.style.display = job?.state === "running" ? "" : "none";
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    bar.style.width = `${pct}%`;
  }
  if (job?.state === "running") {
    msg.textContent = isEn() ? `Re-embedding ${done}/${total || "?"}…` : `正在重算向量 ${done}/${total || "?"}…`;
  } else if (job?.state === "error") {
    msg.textContent = job.error || t("重算失败", "Re-embed failed");
  } else if (job?.state === "done") {
    const count = job?.result?.embedded ?? done;
    msg.textContent = isEn() ? `Re-embedded ${count} events.` : `已完成，共重算 ${count} 条事件向量。`;
  }
}
async function pollReembedJob() {
  clearTimeout(reembedTimer);
  reembedTimer = null;
  try {
    const j = await api("/api/job");
    setReembedProgress(j);
    if (j?.state === "running") {
      reembedTimer = setTimeout(pollReembedJob, 1500);
    } else {
      if ($("reembed-start")) $("reembed-start").disabled = false;
      refreshModels().catch(() => {});
      refreshOverview().catch(() => {});
    }
  } catch {
    if ($("reembed-start")) $("reembed-start").disabled = false;
  }
}
if ($("reembed-start")) {
  $("reembed-start").onclick = async () => {
    if (!window.confirm(t("用当前 Embedding 模型重算全部事件向量？后台执行，期间搜索仍可用。", "Re-embed all event vectors with the current Embedding model? Runs in the background."))) return;
    const btn = $("reembed-start");
    btn.disabled = true;
    if ($("reembed-msg")) $("reembed-msg").textContent = t("启动中…", "Starting…");
    try {
      const j = await api("/api/embed/reembed", {});
      setReembedProgress(j);
      pollReembedJob();
    } catch (e) {
      btn.disabled = false;
      if ($("reembed-msg")) $("reembed-msg").textContent = "";
      toast(e.message, "err");
    }
  };
}

$("edges-clear").onclick = async () => {
  if (!window.confirm(t("删掉全部边和已判过的对，并立即从头重判？这一步不可撤销。", "Delete all edges and judged-pair records and immediately re-judge from scratch? This cannot be undone."))) return;
  const btn = $("edges-clear");
  btn.disabled = true;
  $("edges-msg").textContent = t("清空中…", "Clearing…");
  try {
    const r = await api("/api/edges/clear", { rerun: true });
    $("edges-msg").textContent = isEn()
      ? `Cleared ${r.edges} edges and ${r.pairs} pair records; cursor reset${r.queued ? " and rerun started." : "."}`
      : `已清空 ${r.edges} 条边、${r.pairs} 对判定记录；游标归零${r.queued ? "，已立即触发重判" : ""}`;
    refresh("archive");
    refreshOverview().catch(() => {});
  } catch (e) {
    $("edges-msg").textContent = "";
    toast(e.message, "err");
  } finally {
    btn.disabled = false;
  }
};

if ($("overview-setup-btn")) {
  $("overview-setup-btn").onclick = () => showTab("models");
}

/* ------------------------------------------------------------------ archive */

function preferenceNotes(text) {
  const source = String(text || "");
  const notes = [];
  const hierarchy = [];
  let note = null;
  let fence = "";
  let offset = 0;
  for (const chunk of source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) || []) {
    if (!chunk) continue;
    const line = chunk.replace(/(?:\r\n|\r|\n)$/, "");
    const lineEnd = offset + line.length;
    const code = line.match(/^[ \t]*(`{3,}|~{3,})/);
    const heading = !fence && line.match(/^[ \t]{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/);
    if (heading) {
      hierarchy.length = heading[1].length - 1;
      hierarchy.push(heading[2]);
      note = null;
    } else if (!fence && !line.trim()) {
      note = null;
    } else {
      const item = !fence && line.match(/^[ \t]{0,3}(?:[-+*]|\d+[.)])[ \t]+/);
      if (!note || item) {
        const prefix = item ? item[0].length : (line.match(/^[ \t]*/) || [""])[0].length;
        note = {
          id: notes.length,
          category: hierarchy.filter(Boolean).join(" / "),
          start: offset + prefix,
          end: lineEnd,
          marker: item ? item[0] : "",
        };
        notes.push(note);
      } else {
        note.end = lineEnd;
      }
      if (code && (!fence || (fence[0] === code[1][0] && code[1].length >= fence.length))) {
        fence = fence ? "" : code[1];
      }
    }
    offset += chunk.length;
  }
  return notes.map((item) => ({ ...item, text: source.slice(item.start, item.end) }));
}

function newlineOf(source) {
  return String(source).match(/\r\n|\r|\n/)?.[0] || "\n";
}

function markerOf(note) {
  const marker = String(note?.marker || "");
  const indent = (marker.match(/^[ \t]*/) || [""])[0];
  return /^\d/.test(marker.slice(indent.length)) ? `${indent}- ` : (marker || "- ");
}

function insertPreference(source, note, text) {
  const original = String(source ?? "");
  const line = String(text ?? "").replace(/[\r\n]+/g, " ").trim();
  if (!line) throw new Error(t("每条偏好需为一行非空文本。", "Each preference must be one non-empty line."));
  const newline = newlineOf(original);
  if (note) {
    if (original.slice(note.start, note.end) !== note.text) throw new Error("stale preference range");
    return original.slice(0, note.end) + newline + markerOf(note) + line + original.slice(note.end);
  }
  if (!original) return `- ${line}${newline}`;
  const body = original.endsWith(newline) ? original : original + newline;
  return body + (body.endsWith(newline + newline) ? "" : newline) + `- ${line}${newline}`;
}

function replacePreference(source, note, text) {
  if (source.slice(note.start, note.end) !== note.text) throw new Error("stale preference range");
  const newline = note.text.match(/\r\n|\r|\n/)?.[0] || newlineOf(source);
  const value = String(text).replace(/\r\n|\r|\n/g, newline);
  return source.slice(0, note.start) + value + source.slice(note.end);
}

function removePreference(source, note) {
  const original = String(source ?? "");
  if (original.slice(note.start, note.end) !== note.text) throw new Error("stale preference range");
  let from = note.start;
  while (from > 0 && original[from - 1] !== "\n" && original[from - 1] !== "\r") from--;
  let to = note.end;
  if (original.startsWith("\r\n", to)) to += 2;
  else if (original[to] === "\n" || original[to] === "\r") to += 1;
  return original.slice(0, from) + original.slice(to);
}

let archiveData = null;
let archiveLoading = false;
let archiveError = "";
let archiveLayer = "preferences";
let archiveCategory = null;
let archiveSelecting = false;
let archiveSelectedIds = new Set();
let archivePrefNotes = [];

function closeArchiveModal() {
  const modal = $("archive-detail-modal");
  if (!modal) return;
  modal.classList.remove("on");
  modal.hidden = true;
  modal.setAttribute("aria-hidden", "true");
}

function openArchiveModal(title, htmlOrRender) {
  const modal = $("archive-detail-modal");
  const dialog = $("archive-detail-dialog");
  const body = $("archive-detail-body");
  if (!modal || !dialog || !body) return;
  $("archive-detail-title").textContent = title;
  if (typeof htmlOrRender === "function") {
    body.innerHTML = "";
    htmlOrRender(body);
  } else {
    body.innerHTML = htmlOrRender;
  }
  modal.hidden = false;
  modal.removeAttribute("aria-hidden");
  modal.classList.add("on");
  dialog.focus();
}

if ($("archive-detail-close")) $("archive-detail-close").onclick = closeArchiveModal;
if ($("archive-detail-modal")) {
  $("archive-detail-modal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeArchiveModal();
  });
}

function setArchiveLayer(layer) {
  archiveLayer = layer === "sessions" ? "sessions" : "preferences";
  archiveSelecting = false;
  archiveSelectedIds.clear();
  $("archive-layer-prefs")?.classList.toggle("on", archiveLayer === "preferences");
  $("archive-layer-sessions")?.classList.toggle("on", archiveLayer === "sessions");
  if ($("archive-prefs-pane")) $("archive-prefs-pane").style.display = archiveLayer === "preferences" ? "" : "none";
  if ($("archive-sessions-pane")) $("archive-sessions-pane").style.display = archiveLayer === "sessions" ? "" : "none";
  if ($("archive-pref-title")) {
    $("archive-pref-title").textContent = archiveLayer === "preferences"
      ? t("常驻偏好与画像", "Long-term preferences & profile")
      : t("会话活动", "Session activity");
  }
  renderArchive();
}

function renderArchive() {
  const statusEl = $("archive-status");
  if (statusEl) {
    statusEl.textContent = archiveError || "";
    statusEl.style.display = archiveError ? "" : "none";
  }
  const prefs = archiveData?.preferences;
  const original = prefs?.text ?? "";
  archivePrefNotes = preferenceNotes(original);
  const cats = [...new Set(archivePrefNotes.map((n) => n.category))];
  if (archiveCategory !== null && !cats.includes(archiveCategory)) archiveCategory = null;
  const visibleNotes = archivePrefNotes.filter((n) => archiveCategory === null || n.category === archiveCategory);

  const metaEl = $("archive-pref-meta");
  if (metaEl) {
    const parts = [];
    if (prefs?.updated_ts != null) parts.push(`${t("更新时间", "Updated")} ${when(prefs.updated_ts)}`);
    if (typeof prefs?.text === "string") {
      const chars = Array.from(prefs.text.replace(/\r\n|\r/g, "\n").trim()).length;
      parts.push(`${chars} ${t("字符", "chars")}`);
    }
    metaEl.textContent = parts.join(" · ") || "—";
  }

  const configured = Boolean(prefs?.configured);
  if ($("archive-pref-add")) $("archive-pref-add").disabled = !configured;
  if ($("archive-pref-delete")) $("archive-pref-delete").disabled = !configured || !visibleNotes.length;
  if ($("archive-pref-actions")) $("archive-pref-actions").style.display = archiveSelecting ? "none" : "";
  if ($("archive-pref-del-actions")) $("archive-pref-del-actions").style.display = archiveSelecting ? "" : "none";
  if ($("archive-pref-confirm-del")) {
    const count = [...archiveSelectedIds].filter((id) => visibleNotes.some((n) => n.id === id)).length;
    $("archive-pref-confirm-del").disabled = count === 0;
    $("archive-pref-confirm-del").textContent = count > 0
      ? `${t("确认删除", "Confirm delete")} (${count})`
      : t("确认删除", "Confirm delete");
  }

  const catsEl = $("archive-pref-cats");
  if (catsEl) {
    const catsHtml = cats.length > 1
      ? [null, ...cats].map((cat) => {
        const label = cat === null ? t("全部", "All") : (cat || t("未分类", "Uncategorized"));
        const on = cat === archiveCategory;
        return `<button type="button" class="chip${on ? " on" : ""}" data-cat="${cat === null ? "__all" : esc(cat)}">${esc(label)}</button>`;
      }).join("")
      : "";
    if (catsEl.dataset.lastHtml !== catsHtml) {
      catsEl.innerHTML = catsHtml;
      catsEl.dataset.lastHtml = catsHtml;
      if (cats.length > 1) {
        catsEl.querySelectorAll("button[data-cat]").forEach((btn) => {
          btn.onclick = () => {
            archiveCategory = btn.dataset.cat === "__all" ? null : btn.dataset.cat;
            archiveSelectedIds.clear();
            renderArchive();
          };
        });
      }
    }
  }

  const projects = archiveData?.projects || [];
  const archiveReady = Boolean(archiveData) && !archiveLoading && !archiveError;
  const rawPrefsText = typeof prefs?.text === "string" ? prefs.text : "";
  const showPrefsExample = false;
  const showProjectsExample = false;
  const SAMPLE_PREFS = [
    [t("工作习惯", "Work style"), t("结论先行，回复尽量精简直接", "Lead with the conclusion; keep replies concise")],
    [t("代码风格", "Code style"), t("脚本和工具默认优先使用 Python", "Default to Python for scripts and tooling")],
  ];
  const SAMPLE_PROJECTS = [
    { name: t("笔记工具重构", "notes-app"), desc: t("整理组件拆分与深浅色主题切换规则", "Component split and light/dark theme rules"), count: 12 },
    { name: t("自动化部署", "deploy-pipeline"), desc: t("记录服务端口、环境变量与回滚检查清单", "Service ports, env vars, and rollback checklist"), count: 8 },
  ];

  const listEl = $("archive-pref-list");
  if (listEl) {
    let listHtml;
    if (!archiveData || archiveLoading) {
      listHtml = `<div class="sub">${esc(archiveError ? "—" : t("载入中…", "Loading…"))}</div>`;
    } else if (!visibleNotes.length) {
      // Samples never replace the real empty notice; it stays visible beside them.
      const sample = showPrefsExample ? SAMPLE_PREFS.map(([cat, text]) => `<div class="pref-row">
        <div class="pref-item example-item" data-tour-example="preferences" aria-hidden="true">
          <div class="example-head"><small>${esc(cat)}</small><span class="example-badge">${esc(t("示例", "Example"))}</span></div>
          <span>${esc(text)}</span>
        </div>
      </div>`).join("") : "";
      listHtml = sample + `<div class="sub">${esc(configured
        ? t("暂无常驻偏好，点「新增」添加一条。", "No standing preferences yet. Click Add to create one.")
        : t("未配置前置记忆目录。", "No front-memory directory configured."))}</div>`;
    } else {
      listHtml = visibleNotes.map((note) => {
        const checked = archiveSelectedIds.has(note.id) ? " checked" : "";
        return `<div class="pref-row">
          <button type="button" class="pref-item" data-note-id="${esc(note.id)}">
            <small>${esc(note.category || t("未分类", "Uncategorized"))}</small>
            <span>${esc(note.text)}</span>
          </button>
          ${archiveSelecting ? `<input type="checkbox" class="pref-check ems-check-input" data-note-check="${esc(note.id)}" aria-label="${esc(t("勾选删除", "Select for deletion"))}"${checked}>` : ""}
        </div>`;
      }).join("");
    }
    if (listEl.dataset.lastHtml !== listHtml) {
      listEl.innerHTML = listHtml;
      listEl.dataset.lastHtml = listHtml;
      if (archiveData && !archiveLoading && visibleNotes.length) {
        listEl.querySelectorAll("button[data-note-id]").forEach((btn) => {
          btn.onclick = () => {
            const id = Number(btn.dataset.noteId);
            const note = archivePrefNotes.find((n) => n.id === id);
            if (!note) return;
            if (archiveSelecting) {
              if (archiveSelectedIds.has(id)) archiveSelectedIds.delete(id);
              else archiveSelectedIds.add(id);
              renderArchive();
              return;
            }
            openPreferenceModal(note, original);
          };
        });
        listEl.querySelectorAll("input[data-note-check]").forEach((cb) => {
          cb.onchange = () => {
            const id = Number(cb.dataset.noteCheck);
            if (cb.checked) archiveSelectedIds.add(id);
            else archiveSelectedIds.delete(id);
            renderArchive();
          };
        });
      }
    }
  }

  const sessionsEl = $("archive-session-list");
  if (sessionsEl) {
    const sessions = archiveData?.sessions || [];
    const sessionsHtml = sessions.length
      ? sessions.map((s) => `<div class="session-row">
          <div class="row"><strong>${esc(s.id)}</strong><span class="spacer"></span><span class="pill">${esc(String(s.count))} ${esc(t("条", "events"))}</span></div>
          <div class="sub">${esc(when(s.first))} → ${esc(when(s.last))}</div>
        </div>`).join("")
      : `<div class="sub">${esc(t("暂无会话活动", "No session activity yet"))}</div>`;
    if (sessionsEl.dataset.lastHtml !== sessionsHtml) {
      sessionsEl.innerHTML = sessionsHtml;
      sessionsEl.dataset.lastHtml = sessionsHtml;
    }
  }

  const projGrid = $("archive-project-grid");
  if (projGrid) {
    let projHtml;
    if (!archiveData || archiveLoading) {
      projHtml = `<div class="sub">${esc(archiveError ? "—" : t("载入中…", "Loading…"))}</div>`;
    } else if (!projects.length && showProjectsExample) {
      projHtml = SAMPLE_PROJECTS.map((p) => {
        const countText = `${p.count} ${t("条", "events")}`;
        return `<div class="project-card example-card" data-tour-example="projects" aria-hidden="true">
          <div class="project-card-head">
            <strong>${esc(p.name)}</strong>
            <div class="example-head"><span class="example-badge">${esc(t("示例", "Example"))}</span><span class="pill">${esc(countText)}</span></div>
          </div>
          <div class="project-card-desc">${esc(p.desc)}</div>
          <div class="sub">${esc(t("示例项目卡片", "Sample project"))}</div>
        </div>`;
      }).join("");
    } else if (!projects.length) {
      projHtml = `<div class="sub">${esc(t("暂无项目", "No projects yet"))}</div>`;
    } else {
      projHtml = projects.map((p) => {
        const desc = p.description || p.summary || t("暂无项目简介", "No project description");
        const countText = `${p.events ?? 0} ${t("条", "events")}`;
        return `<button type="button" class="project-card" data-project-name="${esc(p.name)}">
          <div class="project-card-head">
            <strong>${esc(p.name)}</strong>
            <span class="pill">${esc(countText)}</span>
          </div>
          <div class="project-card-desc">${esc(desc)}</div>
          <div class="sub">${esc(t("最近活跃", "Last active"))}: ${esc(when(p.last))}</div>
        </button>`;
      }).join("");
    }
    if (projGrid.dataset.lastHtml !== projHtml) {
      projGrid.innerHTML = projHtml;
      projGrid.dataset.lastHtml = projHtml;
      if (archiveData && !archiveLoading && projects.length) {
        projGrid.querySelectorAll("button[data-project-name]").forEach((btn) => {
          btn.onclick = () => {
            const p = (archiveData?.projects || []).find((row) => row.name === btn.dataset.projectName);
            if (p) openProjectModal(p);
          };
        });
      }
    }
  }
  if (onboardingOpen && activeTab === "archive") scheduleSpotlightReposition();
}

function openPreferenceModal(note, original) {
  openArchiveModal(note.category || t("常驻偏好", "Standing preference"), (body) => {
    body.innerHTML = `
      <div class="archive-doc" id="pref-view-text">${esc(note.text)}</div>
      <div id="pref-edit-wrap" style="display:none">
        <label class="ems-label" for="pref-edit-input">${esc(t("偏好内容", "Preference text"))}</label>
        <textarea id="pref-edit-input" class="ems-input" rows="4" style="min-height:90px">${esc(note.text.replace(/\r\n|\r/g, "\n"))}</textarea>
      </div>
      <div class="archive-error" id="pref-modal-err" style="display:none"></div>
      <div class="acts" style="margin-top:10px">
        <button type="button" class="btn danger" id="pref-modal-del">${esc(t("删除", "Delete"))}</button>
        <button type="button" class="btn" id="pref-modal-edit">${esc(t("编辑", "Edit"))}</button>
        <button type="button" class="btn primary" id="pref-modal-save" style="display:none">${esc(t("保存", "Save"))}</button>
      </div>`;
    const errEl = body.querySelector("#pref-modal-err");
    const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = msg ? "" : "none"; };
    body.querySelector("#pref-modal-edit").onclick = () => {
      body.querySelector("#pref-view-text").style.display = "none";
      body.querySelector("#pref-edit-wrap").style.display = "";
      body.querySelector("#pref-modal-edit").style.display = "none";
      body.querySelector("#pref-modal-save").style.display = "";
    };
    body.querySelector("#pref-modal-save").onclick = async () => {
      const saveBtn = body.querySelector("#pref-modal-save");
      saveBtn.disabled = true;
      liquidState(saveBtn, "busy");
      showErr("");
      try {
        const draft = body.querySelector("#pref-edit-input").value;
        const text = replacePreference(original, note, draft);
        if (text !== original) {
          await api("/api/mem/front/preferences", { text, expected: original });
        }
        liquidState(saveBtn, "done", t("已保存", "Saved"));
        closeArchiveModal();
        toast(t("已保存偏好", "Preferences saved"), "ok");
        await refreshArchive();
      } catch (e) {
        liquidState(saveBtn, "");
        showErr(String(e.message || e));
      } finally {
        saveBtn.disabled = false;
      }
    };
    body.querySelector("#pref-modal-del").onclick = async () => {
      const delBtn = body.querySelector("#pref-modal-del");
      delBtn.disabled = true;
      showErr("");
      try {
        const text = removePreference(original, note);
        await api("/api/mem/front/preferences", { text, expected: original });
        closeArchiveModal();
        toast(t("已删除偏好", "Preference deleted"), "ok");
        await refreshArchive();
      } catch (e) {
        showErr(String(e.message || e));
      } finally {
        delBtn.disabled = false;
      }
    };
  });
}

function openAddPreferenceModal() {
  const original = archiveData?.preferences?.text ?? "";
  const anchor = archiveCategory === null
    ? null
    : [...archivePrefNotes].reverse().find((n) => n.category === archiveCategory) || null;
  openArchiveModal(t("新增常驻偏好", "Add standing preference"), (body) => {
    const targetSec = archiveCategory === null
      ? ""
      : `<div class="sub" style="margin-bottom:6px">${esc(t("新增到分区", "Adding to section"))}: ${esc(archiveCategory || t("未分类", "Uncategorized"))}</div>`;
    body.innerHTML = `
      ${targetSec}
      <label class="ems-label" for="pref-add-input">${esc(t("偏好内容（单行非空文本）", "Preference (single non-empty line)"))}</label>
      <input id="pref-add-input" class="ems-input" placeholder="${esc(t("例如：回复优先给出可执行命令", "e.g. Prefer concise bullet summaries"))}">
      <div class="hint">${esc(t("偏好修改仅写入前置档案，不重算向量。", "Updating preferences writes the archive file without re-embedding."))}</div>
      <div class="archive-error" id="pref-add-err" style="display:none"></div>
      <div class="acts" style="margin-top:12px">
        <button type="button" class="btn" id="pref-add-cancel">${esc(t("取消", "Cancel"))}</button>
        <button type="button" class="btn primary" id="pref-add-save">${esc(t("保存", "Save"))}</button>
      </div>`;
    const input = body.querySelector("#pref-add-input");
    const errEl = body.querySelector("#pref-add-err");
    body.querySelector("#pref-add-cancel").onclick = closeArchiveModal;
    body.querySelector("#pref-add-save").onclick = async () => {
      const line = input.value.trim();
      if (!line || /[\r\n]/.test(line)) {
        errEl.textContent = t("每条偏好需为一行非空文本。", "Each preference must be one non-empty line.");
        errEl.style.display = "";
        return;
      }
      const btn = body.querySelector("#pref-add-save");
      btn.disabled = true;
      liquidState(btn, "busy");
      errEl.style.display = "none";
      try {
        const text = insertPreference(original, anchor, line);
        await api("/api/mem/front/preferences", { text, expected: original });
        liquidState(btn, "done", t("已保存", "Saved"));
        closeArchiveModal();
        toast(t("已新增偏好", "Preference added"), "ok");
        await refreshArchive();
      } catch (e) {
        liquidState(btn, "");
        errEl.textContent = String(e.message || e);
        errEl.style.display = "";
      } finally {
        btn.disabled = false;
      }
    };
    setTimeout(() => input.focus(), 0);
  });
}

function openProjectModal(project) {
  const origSummary = typeof project.summary === "string" ? project.summary : "";
  const origContext = typeof project.context === "string" ? project.context : "";
  const canEdit = typeof project.summary === "string" && typeof project.context === "string";
  const restoreNL = (val, prev) => val.replace(/\r\n|\r|\n/g, prev.match(/\r\n|\r|\n/)?.[0] || "\n");
  const statusLbl = project.status === "archived" ? t("归档", "Archived") : t("活跃", "Active");

  openArchiveModal(project.name, (body) => {
    body.innerHTML = `
      <div class="row" style="margin-bottom:10px">
        <span class="pill">${esc(String(project.events ?? 0))} ${esc(t("条事件", "events"))}</span>
        <span class="pill">${esc(statusLbl)}</span>
        <span class="sub">${esc(t("创建", "Created"))}: ${esc(when(project.created_ts))}</span>
        <span class="sub">${esc(t("最近活跃", "Active"))}: ${esc(when(project.last))}</span>
      </div>
      <div id="proj-view-pane">
        <label class="ems-label">${esc(t("项目简介", "Project description"))}</label>
        <div class="archive-doc">${esc(project.summary || project.description || t("暂无项目简介", "No project description"))}</div>
        <label class="ems-label">${esc(t("项目基本信息", "Project context"))}</label>
        <div class="archive-doc">${esc(project.context || project.intro || t("暂无项目基本信息", "No project context"))}</div>
      </div>
      <div id="proj-edit-pane" style="display:none">
        <label class="ems-label" for="proj-edit-summary">${esc(t("项目简介（单行非空，最多 240 字）", "Description (single non-empty line, max 240 chars)"))}</label>
        <input id="proj-edit-summary" class="ems-input" value="${esc(origSummary.replace(/\r\n|\r/g, "\n"))}">
        <label class="ems-label" for="proj-edit-context">${esc(t("项目基本信息", "Project context"))}</label>
        <textarea id="proj-edit-context" class="ems-input" rows="8" style="min-height:140px">${esc(origContext.replace(/\r\n|\r/g, "\n"))}</textarea>
      </div>
      <div class="archive-error" id="proj-modal-err" style="display:none"></div>
      <div class="acts" style="margin-top:12px;justify-content:space-between">
        <button type="button" class="btn" id="proj-modal-graph">${esc(t("在星图中探索 →", "Explore in star chart →"))}</button>
        <div class="row">
          ${canEdit ? `<button type="button" class="btn" id="proj-modal-edit">${esc(t("编辑", "Edit"))}</button>` : ""}
          <button type="button" class="btn primary" id="proj-modal-save" style="display:none">${esc(t("保存", "Save"))}</button>
        </div>
      </div>`;

    const errEl = body.querySelector("#proj-modal-err");
    body.querySelector("#proj-modal-graph").onclick = () => {
      closeArchiveModal();
      exploreProjectInGraph(project.name);
    };
    const editBtn = body.querySelector("#proj-modal-edit");
    const saveBtn = body.querySelector("#proj-modal-save");
    if (editBtn) {
      editBtn.onclick = () => {
        body.querySelector("#proj-view-pane").style.display = "none";
        body.querySelector("#proj-edit-pane").style.display = "";
        editBtn.style.display = "none";
        saveBtn.style.display = "";
      };
    }
    saveBtn.onclick = async () => {
      errEl.style.display = "none";
      const nextSummary = body.querySelector("#proj-edit-summary").value;
      const nextContext = body.querySelector("#proj-edit-context").value;
      const payload = { project: project.name };
      if (nextSummary !== origSummary.replace(/\r\n|\r/g, "\n")) {
        const nonempty = nextSummary.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
        if (nonempty.length !== 1 || [...nonempty[0]].length > 240) {
          errEl.textContent = t("简介必须是一行非空文本，最多 240 个字符。", "Description must be a single non-empty line up to 240 characters.");
          errEl.style.display = "";
          return;
        }
        payload.summary = restoreNL(nextSummary, origSummary);
        payload.expected_summary = origSummary;
      }
      if (nextContext !== origContext.replace(/\r\n|\r/g, "\n")) {
        payload.context = restoreNL(nextContext, origContext);
        payload.expected_context = origContext;
      }
      if (!("summary" in payload) && !("context" in payload)) {
        closeArchiveModal();
        return;
      }
      saveBtn.disabled = true;
      try {
        await api("/api/mem/front/project", payload);
        closeArchiveModal();
        toast(t("项目档案已保存", "Project archive saved"), "ok");
        await refreshArchive();
      } catch (e) {
        errEl.textContent = String(e.message || e);
        errEl.style.display = "";
      } finally {
        saveBtn.disabled = false;
      }
    };
  });
}

async function refreshArchive() {
  archiveLoading = true;
  try {
    archiveData = await api("/api/mem/archive");
    archiveError = "";
  } catch (e) {
    archiveError = String(e.message || e);
  } finally {
    archiveLoading = false;
  }
  renderArchive();
  refreshOverview().catch(() => {});
}

if ($("archive-layer-prefs")) $("archive-layer-prefs").onclick = () => setArchiveLayer("preferences");
if ($("archive-layer-sessions")) $("archive-layer-sessions").onclick = () => setArchiveLayer("sessions");
if ($("archive-refresh")) $("archive-refresh").onclick = () => refreshArchive();
if ($("archive-pref-add")) $("archive-pref-add").onclick = openAddPreferenceModal;
if ($("archive-pref-delete")) {
  $("archive-pref-delete").onclick = () => {
    archiveSelecting = true;
    archiveSelectedIds.clear();
    renderArchive();
  };
}
if ($("archive-pref-cancel-del")) {
  $("archive-pref-cancel-del").onclick = () => {
    archiveSelecting = false;
    archiveSelectedIds.clear();
    renderArchive();
  };
}
if ($("archive-pref-confirm-del")) {
  $("archive-pref-confirm-del").onclick = async () => {
    const original = archiveData?.preferences?.text ?? "";
    const toRemove = archivePrefNotes.filter((n) => archiveSelectedIds.has(n.id));
    if (!toRemove.length) return;
    if (!window.confirm(t(`确认删除选中的 ${toRemove.length} 条常驻偏好？`, `Delete ${toRemove.length} selected standing preference(s)?`))) return;
    const btn = $("archive-pref-confirm-del");
    btn.disabled = true;
    liquidState(btn, "busy");
    try {
      const nextText = [...toRemove].sort((a, b) => b.start - a.start)
        .reduce((src, note) => removePreference(src, note), original);
      await api("/api/mem/front/preferences", { text: nextText, expected: original });
      liquidState(btn, "done", t("已删除", "Deleted"));
      archiveSelecting = false;
      archiveSelectedIds.clear();
      toast(t("已删除选中偏好", "Selected preferences deleted"), "ok");
      await refreshArchive();
    } catch (e) {
      liquidState(btn, "");
      toast(e.message, "err");
    } finally {
      btn.disabled = false;
    }
  };
}

/* ------------------------------------------------------------------ deep dreaming */

let dreamRuns = [];
let dreamAllRuns = [];
let dreamCurrentRun = null;
let dreamActiveRunId = null;
let dreamPollTimer = null;
let dreamStarting = false;
let dreamClaims = [];
let dreamClaimsLoading = false;
let dreamClaimsError = "";
let dreamClaimsPromise = null;
let dreamClaimsInFlightKey = "";
let dreamClaimsSeq = 0;
let dreamClaimFilter = "open";
let dreamProjectFilter = "";
let dreamRejectingClaimId = "";
let dreamRejectReasonText = "";
let dreamClaimBusyKey = "";
let dreamClaimActionErrorText = "";
let dreamUnavailable = false;
let dreamRequestError = false;
let dreamLastError = "";
let dreamRefreshPromise = null;

function isDreamMissingError(err) {
  const status = Number(err?.status ?? err?.data?.status ?? 0);
  const msg = String(err?.message || err || "");
  return status === 404 || /\b404\b/.test(msg) || /not found/i.test(msg);
}

function noteDreamError(err) {
  if (isDreamMissingError(err)) dreamUnavailable = true;
  else dreamRequestError = true;
  dreamLastError = String(err?.message || err || "");
}

function hideDreamError() {
  const box = $("dream-error");
  if (box) box.style.display = "none";
}

function showDreamClaimActionError(msg) {
  dreamClaimActionErrorText = String(msg || "");
  const el = $("dream-claims-action-error");
  if (!el) return;
  el.textContent = dreamClaimActionErrorText;
  el.style.display = dreamClaimActionErrorText ? "" : "none";
}

function hideDreamIncrementalNotice() {
  const notice = $("dream-incremental-notice");
  if (notice) { notice.textContent = ""; notice.style.display = "none"; }
  const err = $("dream-incremental-error");
  if (err) err.style.display = "none";
  if ($("dream-incremental-error-text")) $("dream-incremental-error-text").textContent = "";
}

function showDreamError(message) {
  const box = $("dream-error");
  const text = $("dream-error-text");
  if (text) text.textContent = message;
  if (box) box.style.display = "";
}

function dreamMissingMessage() {
  return t(
    "当前后台服务尚未启用梦境接口，请重启或更新后台服务",
    "Dreaming endpoints are not enabled in the running service yet — restart or update the background service."
  );
}

async function refreshDreaming() {
  if (dreamRefreshPromise) return dreamRefreshPromise;
  dreamRefreshPromise = (async () => {
    dreamUnavailable = false;
    dreamRequestError = false;
    dreamLastError = "";
    hideDreamError();
    await refreshArchiveDataOnly();
    const cfg = await api("/api/config").catch(() => null);
    if (cfg) lastConfigData = cfg;
    renderDreamProjects();
    await Promise.all([refreshDreamRuns(), refreshDreamClaims(), refreshDreamingOps()]);
    if (dreamUnavailable) showDreamError(dreamMissingMessage());
    else if (dreamRequestError) showDreamError(dreamLastError || t("梦境数据加载失败，请重试。", "Failed to load Dreaming data; please retry."));
    renderDreamPanel();
    renderDreamClaims();
    renderDreamingOps();
  })().finally(() => { dreamRefreshPromise = null; });
  return dreamRefreshPromise;
}

function showDreamIncrementalNotice(message) {
  hideDreamIncrementalNotice();
  if (!message) return;
  const el = $("dream-incremental-notice");
  if (!el) return;
  el.textContent = message;
  el.style.display = "";
  if (el.scrollIntoView) {
    try { el.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch { /* ignore */ }
  }
}

function showDreamIncrementalError(message) {
  hideDreamIncrementalNotice();
  if (!message) return;
  if ($("dream-incremental-error-text")) $("dream-incremental-error-text").textContent = message;
  if ($("dream-incremental-error")) $("dream-incremental-error").style.display = "";
}

async function runDreamIncremental() {
  const btn = $("dream-incremental-btn");
  if (!btn || btn.disabled) return;
  const oldLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = t("整理中…", "Organizing…");
  hideDreamIncrementalNotice();
  try {
    const r = await api("/api/dream/incremental", {});
    const status = String(r?.status || (r?.skipped ? "noop" : "ok"));
    if (status === "ok") {
      toast(t("已整理新增记忆", "New memories organized"), "ok");
      await refreshDreaming();
      await refreshOverview().catch(() => {});
    } else {
      const skipped = String((r && r.skipped) || status || "");
      showDreamIncrementalNotice(dreamIncrementalNotice(skipped));
      await refreshDreaming();
      await refreshOverview().catch(() => {});
    }
  } catch (e) {
    if (e?.status === 404 || isDreamMissingError(e)) {
      dreamUnavailable = true;
      showDreamError(dreamMissingMessage());
      hideDreamIncrementalNotice();
      renderDreamPanel();
      renderDreamClaims();
      renderDreamingOps();
      return;
    }
    showDreamIncrementalError(dreamIncrementalFailure(e));
    if (e?.status === 409) {
      await refreshDreaming().catch(() => {});
    }
  } finally {
    btn.disabled = false;
    btn.textContent = oldLabel || t("整理新增", "Organize new");
  }
}

function dreamStatusLabel(status) {
  return {
    running: t("运行中", "Running"),
    paused: t("已暂停", "Paused"),
    partial: t("部分完成", "Partial"),
    cancelled: t("已取消", "Cancelled"),
    ok: t("已完成", "Completed"),
    error: t("失败", "Failed"),
  }[status] || String(status || "—");
}

function dreamOperationLabel(op) {
  return {
    add: t("新增", "Add"),
    modify: t("修改", "Modify"),
    delete: t("删除", "Delete"),
    merge: t("合并", "Merge"),
    split: t("拆分", "Split"),
    uncertain: t("存疑", "Uncertain"),
  }[String(op || "").toLowerCase()] || String(op || "—");
}

function dreamProposalStatusLabel(status) {
  return {
    open: t("待审阅", "Open"),
    applied: t("已接受", "Accepted"),
    rejected: t("已拒绝", "Rejected"),
    candidate: t("候选", "Candidate"),
  }[status] || String(status || "—");
}

function dreamClaimStatusLabel(status) {
  return {
    pending: t("待验证", "Pending verification"),
    human_confirmed: t("人工确认", "Human confirmed"),
    deep_verified: t("深度验证", "Deep verified"),
    candidate: t("候选假设", "Candidate hypothesis"),
    proposed: t("待确认提案", "Proposed change"),
    detached: t("已脱离", "Detached"),
    rejected: t("已驳回", "Rejected"),
  }[status] || String(status || "—");
}

function dreamClaimStatusTone(status) {
  return {
    pending: "warn",
    human_confirmed: "ok",
    deep_verified: "ok",
    candidate: "warn",
    proposed: "warn",
    detached: "bad",
    rejected: "bad",
  }[status] || "";
}

function dreamVerificationStatusLabel(status) {
  return {
    applied: t("核验已确认", "Verified"),
    confirmed: t("核验已确认", "Verified"),
    deep_verified: t("核验已确认", "Verified"),
    verified: t("核验已确认", "Verified"),
    refuted: t("核验被否定", "Refuted"),
    needs_more_evidence: t("需更多证据", "Needs more evidence"),
  }[status] || String(status || "—");
}

function dreamTriggerLabel(trigger) {
  if (!trigger || typeof trigger !== "object") return trigger || "—";
  return {
    explicit_correction: t("明确纠正", "Explicit correction"),
    threshold: t("达到变化阈值", "Threshold reached"),
    idle: t("空闲触发", "Idle"),
    max_wait: t("最长等待", "Max wait"),
    manual: t("手动", "Manual"),
  }[trigger.trigger] || String(trigger.trigger || "—");
}

function dreamDiffBlock(diff, title) {
  if (!diff) return "";
  return `<label class="ems-label">${esc(title || t("差异", "Diff"))}</label><pre class="dream-diff">${esc(String(diff))}</pre>`;
}

function dreamScopeLabel(scope) {
  const s = scope || {};
  const project = s.project === "*" || !s.project ? t("全部项目", "All projects") : s.project;
  const mode = { all: t("全部历史", "All history"), range: t("时间范围", "Time range"), since_last: t("上次以来", "Since last") }[s.mode] || s.mode || "all";
  return `${project} · ${mode}`;
}

function dreamIdem(prefix) {
  return `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
}

function tsToLocalInput(ts) {
  if (ts == null || ts === "") return "";
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToTs(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms / 1000;
}

function stopDreamPoll() {
  if (dreamPollTimer) clearTimeout(dreamPollTimer);
  dreamPollTimer = null;
}

function renderDreamProgress(run) {
  const d = run?.detail || {};
  const scope = d.scope || {};
  const total = Number(d.events_total || 0);
  const read = Number(d.events_read || 0);
  const pct = total > 0 ? Math.max(3, Math.min(100, Math.round((read / total) * 100)))
    : (run?.status === "running" || run?.status === "paused" ? 8 : 100);
  if ($("dream-progress-bar")) $("dream-progress-bar").style.width = `${pct}%`;
  const batches = Array.isArray(d.batches) ? d.batches.length : 0;
  const batchIndex = Number(d.batch_index || 0);
  const stage = d.stage === "B" ? "Stage B" : (d.stage === "done" ? t("完成", "Done") : "Stage A");
  const modelCalls = Number(d.model_calls_total || 0);
  const toolCalls = Number(d.tool_calls_total || 0);
  if ($("dream-progress-text")) {
    $("dream-progress-text").textContent =
      `${dreamStatusLabel(run?.status)} · #${run?.id ?? "—"} · ${stage} · ${t("已读事件", "Events read")} ${read}/${total}`
      + ` · ${t("批次", "Batches")} ${batchIndex}/${batches}`
      + ` · ${t("模型调用", "Model calls")} ${modelCalls}/${scope.max_model_calls ?? "—"}`
      + ` · ${t("工具调用", "Tool calls")} ${toolCalls}/${scope.max_tool_calls ?? "—"}`;
  }
}

function renderDreamPanel() {
  const panel = $("dream-run-panel");
  if (!panel) return;
  const pill = $("dream-status-pill");
  if (dreamUnavailable) {
    if (pill) { pill.textContent = "—"; pill.className = "pill"; }
    if ($("dream-cancel-btn")) $("dream-cancel-btn").style.display = "none";
    const html = `<div class="sub">${esc(t("梦境数据暂不可用。", "Dreaming data is unavailable."))}</div>`;
    if (panel.dataset.lastHtml !== html || panel.dataset.lastShownId !== "") {
      panel.innerHTML = html;
      panel.dataset.lastHtml = html;
      panel.dataset.lastShownId = "";
    }
    return;
  }
  const active = dreamActiveRunId
    ? dreamRuns.find((r) => r.id === dreamActiveRunId) || dreamCurrentRun
    : null;
  const run = dreamCurrentRun || dreamRuns[0] || null;
  const shown = active || run;
  if (pill) {
    const status = shown?.status || "";
    pill.textContent = shown ? dreamStatusLabel(status) : t("未运行", "Not run");
    pill.className = "pill " + (status === "ok" ? "ok" : ["error", "cancelled"].includes(status) ? "bad"
      : ["running", "paused", "partial"].includes(status) ? "warn" : "");
    pill.toggleAttribute("data-running", status === "running");
  }
  if (!shown) {
    if ($("dream-cancel-btn")) $("dream-cancel-btn").style.display = "none";
    const html = `<div class="sub">${esc(t("还没有深度整理运行记录。", "No deep run yet."))}</div>`;
    if (panel.dataset.lastHtml !== html || panel.dataset.lastShownId !== "") {
      panel.innerHTML = html;
      panel.dataset.lastHtml = html;
      panel.dataset.lastShownId = "";
    }
    return;
  }
  const d = shown.detail || {};
  const proposals = d.proposals || [];
  const openCount = proposals.filter((p) => p.status === "open").length;
  const appliedCount = Number(d.applied_count || 0);
  const rejectedCount = proposals.filter((p) => p.status === "rejected").length;
  const verifiedCount = (d.verifications || []).filter((v) =>
    ["applied", "confirmed", "deep_verified", "verified"].includes(String(v.status || "")) || v.verified === true
  ).length;
  const total = Number(d.events_total || 0);
  const read = Number(d.events_read || 0);
  const busy = ["running", "paused"].includes(shown.status);
  if ($("dream-cancel-btn")) $("dream-cancel-btn").style.display = busy ? "" : "none";
  const options = dreamRuns.slice(0, 12).map((r) =>
    `<option value="${esc(r.id)}"${r.id === shown.id ? " selected" : ""}>#${esc(r.id)} · ${esc(dreamStatusLabel(r.status))} · ${esc(when(r.started_ts))}</option>`
  ).join("");
  const html = `
    <div class="row" style="gap:8px;margin-bottom:8px">
      <strong>#${esc(shown.id)}</strong>
      <span class="sub">${esc(dreamScopeLabel(d.scope || { project: shown.scope }))}</span>
      <span class="sub">${esc(when(shown.started_ts))}</span>
      <span class="spacer"></span>
      ${dreamRuns.length > 1 ? `<select id="dream-run-select" class="ems-input" style="width:auto;max-width:240px">${options}</select>` : ""}
    </div>
    <div class="dream-summary-grid">
      <div class="setup-box"><div class="sub">${esc(t("事件", "Events"))}</div><strong>${read} / ${total}</strong></div>
      <div class="setup-box"><div class="sub">${esc(t("发现", "Findings"))}</div><strong>${(d.findings || []).length}</strong></div>
      <div class="setup-box"><div class="sub">${esc(t("核验", "Verified"))}</div><strong>${verifiedCount}</strong></div>
      <div class="setup-box"><div class="sub">${esc(t("待审阅", "Open"))}</div><strong>${openCount}</strong></div>
      <div class="setup-box"><div class="sub">${esc(t("已接受", "Applied"))}</div><strong>${appliedCount}</strong></div>
      <div class="setup-box"><div class="sub">${esc(t("已拒绝", "Rejected"))}</div><strong>${rejectedCount}</strong></div>
      <div class="setup-box"><div class="sub">${esc(t("模型 / 工具", "Model / tools"))}</div><strong>${Number(d.model_calls_total || 0)} / ${Number(d.tool_calls_total || 0)}</strong></div>
    </div>
    ${shown.error ? `<div class="archive-error">${esc(shown.error)}</div>` : ""}
    ${(d.auto_apply_conflicts || []).length ? `<div class="archive-error">${esc(t("自动应用冲突：", "Auto-apply conflicts: "))}${esc((d.auto_apply_conflicts || []).join("; "))}</div>` : ""}
    <div class="dream-actions">
      <button type="button" class="btn primary" data-dream-action="open-run">${esc(t("查看结果 / 审阅提案", "View results / review proposals"))}</button>
      ${shown.status !== "running" && shown.status !== "ok" && !d.stage_b_done && !d.cancelled ? `<button type="button" class="btn" data-dream-action="resume">${esc(t("继续运行", "Resume run"))}</button>` : ""}
      ${appliedCount > 0 && !busy ? `<button type="button" class="btn danger" data-dream-action="rollback">${esc(t("回滚已应用更改", "Roll back applied changes"))}</button>` : ""}
      ${!busy ? `<button type="button" class="btn" data-dream-action="followup">${esc(t("追问 / Follow-up", "Follow-up"))}</button>` : ""}
      ${!busy ? `<button type="button" class="btn" data-dream-action="rerun">${esc(t("使用相同配置重跑", "Re-run with same scope"))}</button>` : ""}
    </div>
    ${proposals.length ? `<div class="sub" style="margin-top:8px">${esc(t("正文修改、新增、删除等提案都会进入审阅队列，确认后才会写入 Markdown。", "All text-change proposals enter the review queue and are written only after you accept them."))}</div>` : ""}`;
  const shownId = String(shown.id ?? "");
  if (panel.dataset.lastHtml === html && panel.dataset.lastShownId === shownId) return;
  if (document.activeElement === panel.querySelector("#dream-run-select") && panel.dataset.lastShownId === shownId) return;
  panel.innerHTML = html;
  panel.dataset.lastHtml = html;
  panel.dataset.lastShownId = shownId;
  const select = panel.querySelector("#dream-run-select");
  if (select) select.onchange = () => {
    const found = dreamRuns.find((r) => String(r.id) === select.value);
    if (found) { dreamCurrentRun = found; renderDreamPanel(); }
  };
  panel.querySelectorAll("[data-dream-action]").forEach((btn) => {
    btn.onclick = async () => {
      const action = btn.dataset.dreamAction;
      if (action === "open-run") openDreamRunModal(shown.id);
      if (action === "rerun") openDreamConfigModal(d.scope || {});
      if (action === "followup") openDreamFollowupDialog(shown);
      if (action === "resume") {
        btn.disabled = true;
        try {
          const updated = await api(`/api/dream/runs/${shown.id}/resume`, {});
          dreamCurrentRun = updated;
          toast(t("已继续 Deep Dreaming", "Deep Dreaming resumed"), "ok");
          await Promise.all([refreshDreamRuns(), refreshDreamClaims(), refreshDreamingOps()]);
        } catch (e) { toast(String(e.message || e), "err"); btn.disabled = false; }
      }
      if (action === "rollback") {
        if (!window.confirm(t("回滚本轮已应用的更改？", "Roll back the changes applied by this run?"))) return;
        btn.disabled = true;
        try {
          await api(`/api/dream/runs/${shown.id}/rollback`, { idempotency_key: dreamIdem("rollback") });
          toast(t("已回滚", "Rolled back"), "ok");
          await refreshDreaming();
        } catch (e) { toast(String(e.message || e), "err"); btn.disabled = false; }
      }
    };
  });
}

async function refreshDreamRuns() {
  const panel = $("dream-run-panel");
  try {
    const r = await api("/api/dream/runs");
    dreamAllRuns = Array.isArray(r.runs) ? r.runs : [];
    dreamRuns = dreamAllRuns.filter((row) => row.kind === "deep");
    if (dreamActiveRunId) {
      const active = dreamRuns.find((row) => row.id === dreamActiveRunId);
      if (active) dreamCurrentRun = active;
    }
    if (!dreamCurrentRun || !dreamRuns.some((row) => row.id === dreamCurrentRun.id)) {
      dreamCurrentRun = dreamRuns[0] || null;
    }
  } catch (e) {
    noteDreamError(e);
    renderDreamPanel();
    renderDreamingOps();
    return;
  }
  if (panel) renderDreamPanel();
  renderDreamingOps();
}

let dreamingOps = null;

const DREAM_CLAIM_LISTS = ["dream-claims-list"];
const DREAM_CLAIM_FILTERS = ["dream-claims-filter"];

function dreamClaimContainers() {
  return DREAM_CLAIM_LISTS.map($).filter(Boolean);
}

function syncDreamClaimFilters() {
  DREAM_CLAIM_FILTERS.forEach((id) => {
    const sel = $(id);
    if (sel && sel.value !== dreamClaimFilter) sel.value = dreamClaimFilter;
  });
}

function renderDreamProjects() {
  const sel = $("dream-claims-project");
  if (!sel) return;
  const names = (archiveData?.projects || []).map((p) => p.name).filter(Boolean);
  if (dreamProjectFilter && !names.includes(dreamProjectFilter)) dreamProjectFilter = "";
  const current = dreamProjectFilter;
  sel.innerHTML = `<option value="">${esc(t("全部项目", "All projects"))}</option>`
    + names.map((n) => `<option value="${esc(n)}"${n === current ? " selected" : ""}>${esc(n)}</option>`).join("");
  sel.value = current;
}

function dreamActionStatus(error) {
  return Number(error?.status ?? error?.statusCode ?? error?.data?.status ?? 0);
}

function dreamConflictFailure(error) {
  return dreamActionStatus(error) === 409 || /\b409\b|conflict/i.test(String(error?.message || ""));
}

function dreamDetachedFailure(error) {
  return error?.details?.status === "detached"
    || error?.data?.details?.status === "detached"
    || error?.data?.status === "detached"
    || /detached/i.test(String(error?.message || error || ""));
}

function dreamClaimActionError(error) {
  const status = dreamActionStatus(error);
  const message = String(error?.message || error || "");
  if (dreamDetachedFailure(error)) return t("档案已被手动修改，已跳过自动改写并脱离托管。", "The archive was manually edited, so automatic rewriting was skipped and this entry was detached.");
  if (dreamConflictFailure(error)) return t("版本已过期，条目已被更新，请刷新后重试。", "This version is stale; the entry was updated. Refresh and try again.");
  if (status === 404 || /\b404\b|not[ _-]?found/i.test(message)) return t("条目不存在或已被移除。", "The entry no longer exists or was removed.");
  if (status === 502 || /\b502\b|bad gateway/i.test(message)) return t("模型调用失败：", "Model call failed: ") + message;
  return t("操作失败：", "Action failed: ") + message;
}

function dreamIncrementalNotice(skipped) {
  return {
    "no-changes": t("没有待整理的新内容", "No new content to organize"),
    disabled: t("梦境整理未开启", "Dreaming is off"),
    "llm-unavailable": t("未配置模型", "No model configured"),
    "front-memory-unavailable": t("档案未启用", "Archive is not enabled"),
    conflict: t("已有整理任务正在运行", "An organization run is already in progress"),
  }[skipped] || t("当前无法整理", "Cannot organize right now");
}

function dreamIncrementalFailure(error) {
  const status = dreamActionStatus(error);
  const message = String(error?.message || error || "");
  if (dreamConflictFailure(error)) return t("已有整理任务正在运行", "An organization run is already in progress");
  if (status === 502 || /\b502\b|bad gateway/i.test(message)) return t("模型调用失败：", "Model call failed: ") + message;
  return t("整理未完成：", "Organize failed: ") + message;
}

function dreamConversationLabel(role) {
  if (role === "system") return t("系统提示", "System");
  if (role === "user") return t("用户", "User");
  if (role === "assistant") return t("助手", "Assistant");
  if (role === "tool") return t("工具", "Tool");
  return role || t("消息", "Message");
}

function dreamConversationSecretFree(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(dreamConversationSecretFree);
  return Object.keys(value).reduce((out, key) => {
    if (/api[_-]?key|authorization|password|secret|credential/i.test(key)) return out;
    out[key] = dreamConversationSecretFree(value[key]);
    return out;
  }, {});
}

function dreamConversationArguments(call) {
  const raw = call?.arguments;
  if (typeof raw === "string") {
    try { return JSON.stringify(dreamConversationSecretFree(JSON.parse(raw))); }
    catch { return raw; }
  }
  if (raw === undefined || raw === null) return "";
  try { return JSON.stringify(dreamConversationSecretFree(raw)); } catch { return String(raw); }
}

function dreamRunConversation(run) {
  if (Array.isArray(run?.conversation)) return run.conversation;
  if (Array.isArray(run?.detail?.conversation)) return run.detail.conversation;
  return [];
}

function dreamConversationHtml(messages, opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const open = opts.open ? " open" : "";
  const testId = opts.testId || "claim";
  const empty = opts.loading ? t("加载对话中…", "Loading conversation…") : t("暂无对话记录", "No conversation recorded");
  const body = list.length
    ? `<div class="ems-conversation-list">${list.map((message, index) => {
      const role = String(message?.role || "");
      const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
      const parts = [];
      if (message?.reasoning) {
        parts.push(`<div class="ems-conversation-block"><div class="ems-dim">${esc(t("思考过程", "Reasoning"))}</div><div class="ems-conversation-text ems-conversation-reasoning">${esc(String(message.reasoning))}</div></div>`);
      }
      if (message?.content) {
        parts.push(`<div class="ems-conversation-block"><div class="ems-conversation-text">${esc(String(message.content))}</div></div>`);
      }
      if (calls.length) {
        parts.push(`<div class="ems-conversation-block"><div class="ems-dim">${esc(t("工具调用", "Tool calls"))}</div>${calls.map((toolCall, callIndex) => `
          <div class="ems-conversation-call" data-call-index="${callIndex}">
            <span class="ems-mono">${esc(String(toolCall?.name || ""))}</span>
            <pre class="dream-diff ems-conversation-args">${esc(dreamConversationArguments(toolCall))}</pre>
          </div>`).join("")}</div>`);
      }
      return `<div class="ems-conversation-msg" data-role="${esc(role || "unknown")}" data-index="${index}">
        <div class="ems-conversation-head"><strong>${esc(dreamConversationLabel(role))}</strong>${message?.name ? `<span class="ems-dim ems-mono">${esc(String(message.name))}</span>` : ""}${message?.tool_call_id ? `<span class="ems-dim ems-mono">#${esc(String(message.tool_call_id))}</span>` : ""}</div>
        ${parts.join("")}
      </div>`;
    }).join("")}</div>`
    : `<div class="ems-conversation-empty ems-dim">${esc(empty)}</div>`;
  return `<details class="ems-conversation" data-conversation="${esc(testId)}"${open}>
    <summary>${esc(t("对话过程", "Conversation"))}${list.length ? `<span class="ems-dim ems-mono"> · ${list.length}</span>` : ""}</summary>
    ${body}
  </details>`;
}

async function refreshDreamClaims() {
  const containers = dreamClaimContainers();
  if (!containers.length) return;
  const filterKey = `${dreamClaimFilter}\0${dreamProjectFilter}`;
  if (dreamClaimsPromise && dreamClaimsInFlightKey === filterKey) return dreamClaimsPromise;
  const seq = ++dreamClaimsSeq;
  dreamClaimsInFlightKey = filterKey;
  const promise = (async () => {
    try {
      const params = new URLSearchParams();
      if (dreamClaimFilter === "open") params.set("statuses", "pending,candidate,proposed");
      else if (dreamClaimFilter && dreamClaimFilter !== "all") params.set("statuses", dreamClaimFilter);
      if (dreamProjectFilter) params.set("project", dreamProjectFilter);
      params.set("limit", "200");
      const q = `?${params.toString()}`;
      const r = await api(`/api/dream/claims${q}`);
      if (seq !== dreamClaimsSeq) return;
      dreamClaims = Array.isArray(r.claims) ? r.claims : [];
      dreamClaimsError = "";
      if (dreamUnavailable) { dreamUnavailable = false; hideDreamError(); }
      syncDreamClaimFilters();
    } catch (e) {
      if (seq !== dreamClaimsSeq) return;
      dreamClaims = [];
      noteDreamError(e);
      dreamClaimsError = dreamUnavailable ? "" : String(e.message || e);
    }
    renderDreamClaims();
  })().finally(() => {
    if (seq === dreamClaimsSeq) {
      dreamClaimsPromise = null;
      dreamClaimsInFlightKey = "";
    }
  });
  dreamClaimsPromise = promise;
  return promise;
}

function renderDreamClaims({ force = false } = {}) {
  const containers = dreamClaimContainers();
  if (!containers.length) return;
  if ($("dream-claims-count")) $("dream-claims-count").textContent = String(dreamClaims.length);
  showDreamClaimActionError(dreamClaimActionErrorText);
  const busyNow = Boolean(dreamClaimBusyKey);
  const html = dreamUnavailable
    ? `<div class="sub">${esc(t("梦境数据暂不可用。", "Dreaming data is unavailable."))}</div>`
    : dreamClaimsError
      ? `<div class="archive-error">${esc(dreamClaimsError)}</div>`
      : !dreamClaims.length
        ? `<div class="sub dream-empty">${esc(t("当前没有待审核条目。", "No claims waiting for review."))}</div>`
        : dreamClaims.map((claim) => {
        const status = String(claim.status || "");
        const scope = String(claim.scope || "*");
        const claimId = String(claim.id ?? "");
        const reviewable = ["pending", "candidate", "proposed"].includes(status);
        const statusPill = `<span class="pill ${dreamClaimStatusTone(status)}">${esc(dreamClaimStatusLabel(status))}</span>`;
        const rejectOpen = dreamRejectingClaimId === claimId;
        const rowBusy = busyNow && String(dreamClaimBusyKey).startsWith(`${claimId}:`);
        const disabled = busyNow || rowBusy ? "disabled" : "";
        const isDocEdit = Boolean(claim.doc_edit || claim.section === "__doc__");
        const placeLabel = isDocEdit
          ? `${scope === "*" ? t("全局", "Global") : scope} / ${claim.file || ""} · ${t("全文编辑", "Full-doc edit")}`
          : `${scope === "*" ? t("全局", "Global") : scope} / ${claim.file || ""} / ${claim.section || "summary"}`;
        const charDelta = isDocEdit && claim.after_chars !== undefined
          ? ` · ${claim.before_chars ?? 0} → ${claim.after_chars} ${t("字", "chars")}`
          : "";
        const diffHtml = isDocEdit && claim.diff
          ? `<pre class="ems-dream-diff ems-dream-doc-diff" data-dream-doc-diff>${String(claim.diff).split("\n").map((line) => {
              const cls = (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@"))
                ? "ems-dream-diff-line ems-dream-diff-hunk"
                : line.startsWith("+")
                  ? "ems-dream-diff-line ems-dream-diff-add"
                  : line.startsWith("-")
                    ? "ems-dream-diff-line ems-dream-diff-del"
                    : "ems-dream-diff-line";
              return `<span class="${cls}">${esc(line)}</span>`;
            }).join("")}</pre>`
          : "";
        return `<div class="dream-claim-item${rowBusy ? " busy" : ""}" data-claim-id="${esc(claimId)}" data-claim-version="${esc(claim.version ?? "")}"${isDocEdit ? ' data-doc-edit="true"' : ""}>
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:4px">
            ${statusPill}
            <span class="sub">${esc(placeLabel)}</span>
            <span class="sub">${esc(claimId)}</span>
            <span class="sub">版本 v${esc(claim.version ?? "—")}</span>
            ${claim.project ? `<span class="sub">${esc(claim.project)}</span>` : ""}
            <span class="spacer"></span>
          </div>
          <div><span data-dream-claim-text="${esc(claimId)}">${esc((isDocEdit ? (claim.reason || claim.text) : claim.text) || "")}</span></div>
          ${diffHtml}
          <div class="sub" style="margin-top:4px">${esc(t("证据", "Evidence"))} ${(claim.evidence || []).length} · ${esc(t("版本", "Versions"))} ${(claim.versions || []).length}${esc(charDelta)}</div>
          <div class="ems-edit-actions dream-claim-actions" style="margin-top:8px">
            <button type="button" class="btn" data-claim-action="confirm" data-claim-confirm ${reviewable && !disabled ? "" : "disabled"}>${esc(t("确认", "Confirm"))}</button>
            <button type="button" class="btn" data-claim-action="reject" data-claim-reject ${reviewable && !disabled && !rejectOpen ? "" : "disabled"}>${esc(t("驳回", "Reject"))}</button>
            <button type="button" class="btn ghost" data-claim-action="details">${esc(t("详情", "Details"))}</button>
          </div>
          ${rejectOpen ? `<div class="ems-dream-reject" data-claim-reject-confirm>
            <div class="ems-conversation-text">${esc(t("确认驳回这条待审核内容？", "Reject this pending entry?"))}</div>
            <div class="ems-field ems-field-wide">
              <label class="ems-label" for="claim-reject-reason-${esc(claimId)}">${esc(t("驳回原因（可选）", "Rejection reason (optional)"))}</label>
              <textarea id="claim-reject-reason-${esc(claimId)}" class="ems-input ems-textarea" rows="2" maxlength="1000" data-claim-reject-reason placeholder="${esc(t("可补充原因，便于后续追溯", "Optional: add a reason for future reference"))}">${esc(dreamRejectReasonText)}</textarea>
            </div>
            <div class="ems-edit-actions">
              <button type="button" class="btn" data-claim-reject-cancel ${disabled}>${esc(t("取消", "Cancel"))}</button>
              <button type="button" class="btn primary" data-claim-reject-confirm-submit ${disabled}>${esc(t("确认驳回", "Reject entry"))}</button>
            </div>
          </div>` : ""}
        </div>`;
      }).join("");
  containers.forEach((list) => {
    if (!force) {
      if (list.dataset.lastHtml === html) return;
      if (dreamRejectingClaimId && list.querySelector("[data-claim-reject-reason]")) return;
      if (document.activeElement?.closest?.("[data-claim-reject-confirm]")) return;
    }
    list.innerHTML = html;
    list.dataset.lastHtml = html;
    if (dreamClaimsError) return;
    list.querySelectorAll(".dream-claim-item").forEach((row) => {
      const claimId = row.dataset.claimId;
      const claim = dreamClaims.find((c) => String(c.id) === claimId);
      if (!claim) return;
      const rawVersion = row.dataset.claimVersion;
      const parsedVersion = Number(rawVersion);
      const renderedVersion = rawVersion !== "" && Number.isInteger(parsedVersion) ? parsedVersion : claim.version;
      const act = async (action, extra) => {
        if (dreamClaimBusyKey) return;
        dreamClaimBusyKey = `${claimId}:${action}`;
        showDreamClaimActionError("");
        renderDreamClaims({ force: true });
        try {
          const body = action === "confirm" || action === "reject" ? { version: renderedVersion, ...(extra || {}) } : (extra || {});
          await api(`/api/dream/claims/${encodeURIComponent(claimId)}/${action}`, body);
          toast(action === "confirm" ? t("已确认条目", "Claim confirmed") : action === "reject" ? t("已驳回", "Rejected") : t("已恢复条目", "Claim restored"), "ok");
          if (action === "reject") { dreamRejectingClaimId = ""; dreamRejectReasonText = ""; }
          await refreshDreaming();
        } catch (e) {
          showDreamClaimActionError(dreamClaimActionError(e));
          if (dreamConflictFailure(e)) await refreshDreaming().catch(() => {});
        } finally {
          dreamClaimBusyKey = "";
          renderDreamClaims({ force: true });
        }
      };
      row.querySelectorAll("[data-claim-action]").forEach((btn) => {
        btn.onclick = () => {
          const action = btn.dataset.claimAction;
          if (action === "details" || action === "detail") {
            showDreamClaimActionError("");
            openDreamClaimModal(claimId);
            return;
          }
          if (action === "revise") {
            showDreamClaimActionError("");
            openDreamClaimModal(claimId, { startRevise: true });
            return;
          }
          if (action === "reject") {
            showDreamClaimActionError("");
            dreamRejectingClaimId = claimId;
            dreamRejectReasonText = "";
            renderDreamClaims({ force: true });
            return;
          }
          if (action === "confirm") return act("confirm");
          if (action === "restore") return act("restore");
        };
      });
      const rejectReasonEl = row.querySelector("[data-claim-reject-reason]");
      if (rejectReasonEl) {
        rejectReasonEl.oninput = () => { dreamRejectReasonText = rejectReasonEl.value; };
      }
      const rejectCancel = row.querySelector("[data-claim-reject-cancel]");
      if (rejectCancel) {
        rejectCancel.onclick = () => {
          dreamRejectingClaimId = "";
          dreamRejectReasonText = "";
          dreamClaimActionErrorText = "";
          renderDreamClaims({ force: true });
        };
      }
      const rejectSubmit = row.querySelector("[data-claim-reject-confirm-submit]");
      if (rejectSubmit) {
        rejectSubmit.onclick = () => {
          const reason = String(rejectReasonEl?.value ?? dreamRejectReasonText ?? "").trim();
          return act("reject", reason ? { reason } : null);
        };
      }
    });
  });
}

async function refreshArchiveDataOnly() {
  try {
    archiveData = await api("/api/mem/archive");
    renderArchive();
  } catch { /* archive refresh is best-effort after claim actions */ }
}

function openDreamClaimModal(claimId, opts = {}) {
  const startRevise = Boolean(opts && opts.startRevise);
  openArchiveModal(t("认知条目详情", "Claim details"), (body) => {
    body.innerHTML = `<div class="sub">${esc(t("载入中…", "Loading…"))}</div>`;
    const claimKey = encodeURIComponent(claimId);
    const state = {
      claim: null, versions: [], evidence: [], changes: [],
      conversation: [], revisedConversation: null,
      conversationLoading: false, revising: startRevise, rejectOpen: false,
      reviseText: "", rejectReason: "", reply: "", actionError: "", busy: false, loadSeq: 0,
    };
    const messagesForView = () => state.revisedConversation || state.conversation;

    const render = () => {
      const c = state.claim;
      if (!c) {
        body.innerHTML = `<div class="archive-error ems-error" role="alert" data-claim-error>${esc(state.actionError || t("载入失败", "Failed to load"))}</div>`;
        return;
      }
      const status = String(c.status || "");
      const reviewable = ["pending", "candidate", "proposed"].includes(status);
      const versions = state.versions;
      const evidence = state.evidence;
      const changes = state.changes;
      const messages = messagesForView();
      const convoTestId = state.revising ? "claim-revise" : "claim";
      const convoHtml = dreamConversationHtml(messages, {
        open: false, loading: state.conversationLoading, testId: convoTestId,
      });
      const rejectPanel = state.rejectOpen ? `<div class="ems-dream-reject" data-claim-reject-confirm>
        <div class="ems-conversation-text">${esc(t("确认驳回这条待审核内容？", "Reject this pending entry?"))}</div>
        <div class="ems-field ems-field-wide">
          <label class="ems-label" for="claim-reject-reason">${esc(t("驳回原因（可选）", "Rejection reason (optional)"))}</label>
          <textarea id="claim-reject-reason" class="ems-input ems-textarea" rows="2" maxlength="1000" data-claim-reject-reason placeholder="${esc(t("可补充原因，便于后续追溯", "Optional: add a reason for future reference"))}">${esc(state.rejectReason)}</textarea>
        </div>
        <div class="ems-edit-actions">
          <button type="button" class="btn" data-claim-reject-cancel ${state.busy ? "disabled" : ""}>${esc(t("取消", "Cancel"))}</button>
          <button type="button" class="btn primary" data-claim-reject-confirm-submit ${state.busy ? "disabled" : ""}>${esc(state.busy ? t("正在驳回…", "Rejecting…") : t("确认驳回", "Reject entry"))}</button>
        </div>
      </div>` : "";
      const replyBlock = state.reply
        ? `<div class="ems-dream-reply" role="status" data-claim-revise-reply><strong>${esc(t("修改结果", "Revision result"))}</strong><div class="ems-conversation-text">${esc(state.reply)}</div></div>`
        : "";
      const reviseView = `${convoHtml}
        <div class="ems-dream-revise" data-claim-revise-form>
          <div class="ems-field ems-field-wide">
            <label class="ems-label" for="claim-revise-input">${esc(t("修改意见", "Revision notes"))}</label>
            <textarea id="claim-revise-input" class="ems-input ems-textarea" rows="4" maxlength="4000" data-claim-revise-input placeholder="${esc(t("说明希望模型如何修改这条内容", "Describe how the model should revise this entry"))}">${esc(state.reviseText)}</textarea>
          </div>
          <div class="ems-edit-actions">
            <button type="button" class="btn" data-claim-revise-cancel ${state.busy ? "disabled" : ""}>${esc(t("返回条目", "Back to claim"))}</button>
            <button type="button" class="btn primary" data-claim-revise-submit ${state.busy || !state.reviseText.trim() ? "disabled" : ""}>${esc(state.busy ? t("正在提交…", "Submitting…") : t("提交修改意见", "Submit revision"))}</button>
          </div>
        </div>`;
      const normalView = `${convoHtml}
        <label class="ems-label" style="margin-top:10px">${esc(t("版本历史", "Version history"))} (${versions.length})</label>
        <div class="dream-claim-versions">${versions.slice().reverse().map((v) => `
          <div class="dream-claim-version">
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <strong>v${esc(v.version)}</strong>
              <span class="pill ${String(v.status) === "human_confirmed" || String(v.status) === "deep_verified" ? "ok" : ""}">${esc(dreamClaimStatusLabel(v.status))}</span>
              <span class="sub">${esc(when(v.created_ts))}</span>
              ${Number(v.version) === Number(c.version) ? `<span class="sub">${esc(t("当前版本", "Current version"))}</span>` : ""}
              <span class="spacer"></span>
              <button type="button" class="btn ghost" data-restore-version="${esc(v.version)}" ${state.busy ? "disabled" : ""}>${esc(t("恢复此版本", "Restore this version"))}</button>
            </div>
            <div style="margin-top:4px">${esc(v.text || "")}</div>
            ${v.reason ? `<div class="sub">${esc(v.reason)}</div>` : ""}
          </div>`).join("") || `<div class="sub">—</div>`}</div>
        <label class="ems-label" style="margin-top:10px">${esc(t("证据", "Evidence"))} (${evidence.length})</label>
        <div class="dream-evidence" id="dream-claim-evidence">${evidence.length
          ? evidence.map((ev) => `<div class="dream-evidence-item"><button type="button" class="link-btn" data-peek-event="${esc(ev.event_id)}">#${esc(ev.event_id)}</button>${ev.role ? ` <span class="sub">${esc(ev.role)}</span>` : ""}</div>`).join("")
          : `<div class="sub">—</div>`}</div>
        <label class="ems-label" style="margin-top:10px">${esc(t("变更记录", "Changes"))} (${changes.length})</label>
        <div class="dream-claim-changes">${changes.slice().reverse().map((ch) => `
          <div class="dream-evidence-item">
            <strong>${esc(dreamOperationLabel(ch.operation))}</strong>
            <span class="pill ${ch.status === "applied" ? "ok" : ch.status === "pending_confirmation" ? "warn" : "bad"}">${esc(ch.status || "")}</span>
            <span class="sub">${esc(when(ch.created_ts))}${ch.run_id ? ` · run #${esc(ch.run_id)}` : ""}</span>
            ${ch.reason ? `<div class="sub">${esc(ch.reason)}</div>` : ""}
            ${ch.diff ? `<pre class="dream-diff">${esc(ch.diff)}</pre>` : ""}
          </div>`).join("") || `<div class="sub">—</div>`}</div>`;
      const isDocEdit = Boolean(c.doc_edit || c.section === "__doc__");
      const detailPlace = isDocEdit
        ? `${c.scope === "*" ? t("全局", "Global") : (c.scope || "*")}${c.project ? ` · ${c.project}` : ""} / ${c.file || ""} · ${t("全文编辑", "Full-doc edit")}`
        : `${c.scope === "*" ? t("全局", "Global") : (c.scope || "*")}${c.project ? ` · ${c.project}` : ""} / ${c.file || ""} / ${c.section || "summary"}`;
      const detailDiffHtml = isDocEdit && c.diff
        ? `<pre class="ems-dream-diff ems-dream-doc-diff" data-dream-doc-diff>${String(c.diff).split("\n").map((line) => {
            const cls = (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@"))
              ? "ems-dream-diff-line ems-dream-diff-hunk"
              : line.startsWith("+")
                ? "ems-dream-diff-line ems-dream-diff-add"
                : line.startsWith("-")
                  ? "ems-dream-diff-line ems-dream-diff-del"
                  : "ems-dream-diff-line";
            return `<span class="${cls}">${esc(line)}</span>`;
          }).join("")}</pre>`
        : "";
      body.innerHTML = `
        ${state.actionError ? `<div class="archive-error ems-error" role="alert" data-claim-error style="margin-bottom:8px">${esc(state.actionError)}</div>` : ""}
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <span class="pill ${dreamClaimStatusTone(status)}">${esc(dreamClaimStatusLabel(status))}</span>
          <span class="sub">${esc(detailPlace)}</span>
          <span class="sub">${esc(c.id || claimId)}</span>
          <span class="sub">${esc(t("版本", "Version"))} ${esc(c.version ?? "—")}</span>
          ${isDocEdit && c.after_chars !== undefined ? `<span class="sub">${esc(String(c.before_chars ?? 0))} → ${esc(String(c.after_chars))} ${esc(t("字", "chars"))}</span>` : ""}
        </div>
        <div class="archive-doc ems-dream-text" data-dream-claim-text="${esc(c.id || claimId)}">${esc((isDocEdit ? (c.reason || c.text) : c.text) || "—")}</div>
        ${detailDiffHtml}
        <div class="ems-edit-actions row" style="margin-top:8px;flex-wrap:wrap">
          ${reviewable ? `<button type="button" class="btn primary" data-claim-action="confirm" data-claim-confirm ${state.busy ? "disabled" : ""}>${esc(t("确认此版本", "Confirm this version"))}</button>` : ""}
          ${reviewable && !state.rejectOpen ? `<button type="button" class="btn" data-claim-reject ${state.busy ? "disabled" : ""}>${esc(t("驳回", "Reject"))}</button>` : ""}
          ${reviewable && !state.revising ? `<button type="button" class="btn" data-claim-revise ${state.busy ? "disabled" : ""}>${esc(t("驳回并让模型重改", "Reject & ask model to revise"))}</button>` : ""}
          <button type="button" class="btn" data-claim-action="restore" ${state.busy ? "disabled" : ""}>${esc(t("恢复到最近确认版本", "Restore latest confirmed version"))}</button>
        </div>
        ${rejectPanel}
        ${replyBlock}
        ${state.revising ? reviseView : normalView}`;
      body.querySelectorAll("[data-claim-confirm]").forEach((btn) => { btn.onclick = () => submitConfirm(); });
      body.querySelectorAll("[data-claim-reject]").forEach((btn) => {
        btn.onclick = () => { state.actionError = ""; state.rejectOpen = true; state.rejectReason = ""; render(); };
      });
      body.querySelectorAll("[data-claim-revise]").forEach((btn) => {
        btn.onclick = () => { state.actionError = ""; state.revising = true; state.reply = ""; render(); };
      });
      const rejectReasonEl = body.querySelector("[data-claim-reject-reason]");
      if (rejectReasonEl) rejectReasonEl.oninput = () => { state.rejectReason = rejectReasonEl.value; };
      const rejectCancel = body.querySelector("[data-claim-reject-cancel]");
      if (rejectCancel) rejectCancel.onclick = () => { state.actionError = ""; state.rejectOpen = false; state.rejectReason = ""; render(); };
      body.querySelectorAll("[data-claim-reject-confirm-submit]").forEach((btn) => { btn.onclick = () => submitReject(); });
      const reviseEl = body.querySelector("[data-claim-revise-input]");
      if (reviseEl) {
        reviseEl.oninput = () => {
          state.reviseText = reviseEl.value;
          const submit = body.querySelector("[data-claim-revise-submit]");
          if (submit) submit.disabled = state.busy || !reviseEl.value.trim();
        };
      }
      const reviseCancel = body.querySelector("[data-claim-revise-cancel]");
      if (reviseCancel) reviseCancel.onclick = () => { state.actionError = ""; state.revising = false; state.reviseText = ""; render(); };
      body.querySelectorAll("[data-claim-revise-submit]").forEach((btn) => { btn.onclick = () => submitRevise(); });
      body.querySelectorAll('[data-claim-action="restore"]').forEach((btn) => { btn.onclick = () => submitRestore(null); });
      body.querySelectorAll("[data-restore-version]").forEach((btn) => {
        btn.onclick = () => submitRestore(Number(btn.dataset.restoreVersion));
      });
      const evBox = body.querySelector("#dream-claim-evidence");
      if (evBox) {
        evBox.querySelectorAll("[data-peek-event]").forEach((b) => {
          b.onclick = () => peekDreamEvent(Number(b.dataset.peekEvent), evBox);
        });
      }
    };

    const load = async (loadOpts = {}) => {
      const seq = ++state.loadSeq;
      if (!loadOpts.keepError) state.actionError = "";
      try {
        const raw = await api(`/api/dream/claims/${claimKey}`);
        if (seq !== state.loadSeq) return;
        const c = raw && raw.claim && typeof raw.claim === "object" ? { ...raw, ...raw.claim } : (raw || {});
        state.claim = c;
        state.versions = Array.isArray(raw?.versions) ? raw.versions : (Array.isArray(c.versions) ? c.versions : []);
        state.evidence = Array.isArray(raw?.evidence) ? raw.evidence : (Array.isArray(c.evidence) ? c.evidence : []);
        state.changes = Array.isArray(raw?.changes) ? raw.changes : (Array.isArray(c.changes) ? c.changes : []);
        state.revisedConversation = null;
        const direct = Array.isArray(raw?.conversation) ? raw.conversation
          : (Array.isArray(c.conversation) ? c.conversation : null);
        const lastRunId = c.last_run_id ?? c.run_id ?? raw?.last_run_id ?? raw?.run_id;
        if (direct) {
          state.conversation = direct;
          state.conversationLoading = false;
          render();
          return;
        }
        state.conversation = [];
        state.conversationLoading = Boolean(lastRunId != null);
        render();
        if (lastRunId != null) {
          try {
            const run = await api(`/api/dream/runs/${encodeURIComponent(lastRunId)}`);
            if (seq !== state.loadSeq) return;
            state.conversation = dreamRunConversation(run);
          } catch {
            if (seq === state.loadSeq) state.conversation = [];
          }
          state.conversationLoading = false;
          if (seq === state.loadSeq) render();
        }
      } catch (e) {
        if (seq !== state.loadSeq) return;
        state.actionError = state.actionError || dreamClaimActionError(e);
        state.claim = state.claim || null;
        render();
      }
    };

    const submitConfirm = async () => {
      if (state.busy || !state.claim) return;
      state.busy = true;
      state.actionError = "";
      render();
      try {
        await api(`/api/dream/claims/${claimKey}/confirm`, { version: state.claim.version });
        toast(t("已确认条目", "Claim confirmed"), "ok");
        state.busy = false;
        await load();
        await refreshDreaming().catch(() => {});
      } catch (e) {
        state.busy = false;
        state.actionError = dreamClaimActionError(e);
        if (dreamConflictFailure(e)) await load({ keepError: true });
        else render();
      }
    };

    const submitReject = async () => {
      if (state.busy || !state.claim) return;
      const input = body.querySelector("[data-claim-reject-reason]");
      const reason = String(input?.value ?? state.rejectReason ?? "").trim();
      state.busy = true;
      state.actionError = "";
      render();
      try {
        const reqBody = reason ? { version: state.claim.version, reason } : { version: state.claim.version };
        await api(`/api/dream/claims/${claimKey}/reject`, reqBody);
        toast(t("已驳回", "Rejected"), "ok");
        closeArchiveModal();
        refreshDreaming().catch(() => {});
      } catch (e) {
        state.busy = false;
        state.actionError = dreamClaimActionError(e);
        if (dreamConflictFailure(e)) await load({ keepError: true });
        else render();
      }
    };

    const submitRevise = async () => {
      if (state.busy || !state.claim) return;
      const input = body.querySelector("[data-claim-revise-input]");
      const question = String(input?.value ?? state.reviseText ?? "").trim();
      if (!question) {
        state.actionError = t("请填写修改意见。", "Enter revision notes.");
        render();
        return;
      }
      state.busy = true;
      state.actionError = "";
      state.reply = "";
      render();
      try {
        const result = await api(`/api/dream/claims/${claimKey}/revise`, { version: state.claim.version, question });
        if (result?.claim && typeof result.claim === "object") state.claim = { ...state.claim, ...result.claim };
        const run = result?.run && typeof result.run === "object" ? result.run : null;
        let conv = Array.isArray(result?.conversation) && result.conversation.length ? result.conversation : null;
        if (!conv) {
          const fromRun = dreamRunConversation(run);
          if (fromRun.length) conv = fromRun;
        }
        if (!conv) {
          const rid = result?.run_id ?? run?.id;
          if (rid != null) {
            try {
              const fetched = dreamRunConversation(await api(`/api/dream/runs/${encodeURIComponent(rid)}`));
              if (fetched.length) conv = fetched;
            } catch { /* keep previous conversation */ }
          }
        }
        if (conv && conv.length) state.revisedConversation = conv;
        state.reply = String(result?.reply ?? "").trim() || t("已提交修改意见", "Revision submitted");
        state.reviseText = "";
        toast(t("已提交修改意见", "Revision submitted"), "ok");
        state.busy = false;
        render();
        refreshDreaming().catch(() => {});
      } catch (e) {
        state.busy = false;
        state.reply = "";
        state.actionError = dreamClaimActionError(e);
        if (dreamConflictFailure(e)) await load({ keepError: true });
        else render();
      }
    };

    const submitRestore = async (version) => {
      if (state.busy || !state.claim) return;
      state.busy = true;
      state.actionError = "";
      render();
      try {
        const reqBody = version != null ? { version } : {};
        await api(`/api/dream/claims/${claimKey}/restore`, reqBody);
        toast(t("已恢复条目", "Claim restored"), "ok");
        state.busy = false;
        await load();
        await refreshDreaming().catch(() => {});
      } catch (e) {
        state.busy = false;
        state.actionError = dreamClaimActionError(e);
        if (dreamConflictFailure(e)) await load({ keepError: true });
        else render();
      }
    };

    load();
  });
}

async function refreshDreamingOps() {
  try {
    dreamingOps = await api("/api/dream/status");
  } catch (e) {
    noteDreamError(e);
    dreamingOps = null;
    renderDreamingOps();
    return;
  }
  renderDreamingOps();
}

function renderDreamingOps() {
  const queueEl = $("dream-ops-queue");
  const listEl = $("dream-ops-list");
  if (queueEl) {
    if (dreamUnavailable) {
      queueEl.textContent = t("梦境数据暂不可用。", "Dreaming data is unavailable.");
    } else if (!dreamingOps) {
      queueEl.textContent = "—";
    } else {
      const scopes = Array.isArray(dreamingOps.scopes) ? dreamingOps.scopes : [];
      const statusLine = `${dreamingOps.enabled ? t("已启用", "Enabled") : t("未启用", "Disabled")} · ${dreamingOps.llm_configured ? t("模型已配置", "LLM configured") : t("模型未配置", "LLM not configured")}`;
      const pending = scopes.reduce((sum, sc) => sum + Number(sc.pending_changes || 0), 0);
      const due = scopes.filter((sc) => sc.due).map((sc) => sc.scope === "*" ? t("全局", "Global") : sc.scope);
      const parts = [statusLine, t(`待处理变化 ${pending}`, `Pending changes ${pending}`)];
      if (due.length) parts.push(t(`已到期：${due.join("、")}`, `Due: ${due.join(", ")}`));
      queueEl.textContent = parts.join(" · ");
    }
  }
  if (!listEl) return;
  if (dreamUnavailable) {
    listEl.innerHTML = `<div class="sub">${esc(t("梦境数据暂不可用。", "Dreaming data is unavailable."))}</div>`;
    return;
  }
  const runs = dreamAllRuns.slice(0, 30);
  listEl.innerHTML = runs.length ? runs.map((r) => `
    <button type="button" class="dream-op-run" data-open-dream-run="${esc(r.id)}" data-run-kind="${esc(r.kind || "incremental")}">
      <strong>#${esc(r.id)}</strong>
      <span class="pill">${esc(r.kind === "deep" ? t("深度", "Deep") : t("自动", "Auto"))}</span>
      <span class="pill ${r.status === "ok" ? "ok" : ["error", "cancelled"].includes(r.status) ? "bad" : "warn"}">${esc(dreamStatusLabel(r.status))}</span>
      <span class="sub">${esc(dreamScopeLabel(r.detail?.scope || { project: r.scope }))} · ${esc(when(r.started_ts))}</span>
      <span class="spacer"></span>
      <span class="sub">${esc(t("已读", "Read"))} ${Number(r.detail?.events_read || 0)}/${Number(r.detail?.events_total || 0)} · ${esc(t("模型", "Model"))} ${Number(r.detail?.model_calls_total || 0)}</span>
    </button>`).join("") : `<div class="sub dream-empty">${esc(t("还没有整理记录。", "No runs yet."))}</div>`;
  listEl.querySelectorAll("[data-open-dream-run]").forEach((btn) => {
    btn.onclick = () => {
      const id = Number(btn.dataset.openDreamRun);
      if (btn.dataset.runKind === "deep") openDreamRunModal(id);
      else openIncrementalRunModal(id);
    };
  });
}

async function startDreamRun(payload) {
  if (dreamStarting) return;
  dreamStarting = true;
  stopDreamPoll();
  dreamActiveRunId = null;
  if ($("dream-cancel-btn")) $("dream-cancel-btn").style.display = "";
  if ($("dream-progress-wrap")) $("dream-progress-wrap").style.display = "";
  if ($("dream-progress-bar")) $("dream-progress-bar").style.width = "3%";
  if ($("dream-progress-text")) $("dream-progress-text").textContent = t("正在启动 Deep Dreaming…", "Starting Deep Dreaming…");
  let done = false;
  const poll = async () => {
    if (done) return;
    try {
      const r = await api("/api/dream/runs");
      dreamRuns = (r.runs || []).filter((row) => row.kind === "deep");
      const active = dreamRuns.find((row) => row.status === "running" || row.status === "paused");
      if (active) {
        dreamActiveRunId = active.id;
        dreamCurrentRun = active;
        renderDreamProgress(active);
        renderDreamPanel();
        if ($("dream-cancel-btn")) $("dream-cancel-btn").style.display = "";
      }
    } catch { /* transient poll error; the POST result remains authoritative */ }
    if (!done) dreamPollTimer = setTimeout(poll, 600);
  };
  poll();
  try {
    const run = await api("/api/dream/runs", payload);
    done = true;
    stopDreamPoll();
    dreamActiveRunId = null;
    dreamCurrentRun = run;
    if (run.status === "ok") {
      toast(t("Deep Dreaming 已完成", "Deep Dreaming completed"), "ok");
    } else if (run.status === "partial") {
      toast(t("Deep Dreaming 部分完成，可继续运行或查看结果", "Deep Dreaming finished partially; resume or inspect results"), "err");
    } else if (run.status === "error") {
      toast(t("Deep Dreaming 失败：", "Deep Dreaming failed: ") + String(run.error || ""), "err");
    } else if (run.status === "cancelled") {
      toast(t("Deep Dreaming 已取消", "Deep Dreaming cancelled"), "err");
    } else {
      toast(t("Deep Dreaming 已结束：", "Deep Dreaming finished: ") + dreamStatusLabel(run.status), "err");
    }
    await refreshDreamRuns();
    await refreshDreaming();
  } catch (e) {
    done = true;
    stopDreamPoll();
    dreamActiveRunId = null;
    toast(String(e.message || e), "err");
    await refreshDreamRuns();
    await Promise.all([refreshDreamClaims(), refreshDreamingOps()]);
  } finally {
    dreamStarting = false;
    if ($("dream-cancel-btn")) $("dream-cancel-btn").style.display = "none";
    if ($("dream-progress-wrap")) $("dream-progress-wrap").style.display = "none";
    renderDreamPanel();
  }
}

function dreamCfgHasDeepHistory(project) {
  return dreamRuns.some((r) =>
    r.kind === "deep" && r.status === "ok" && String(r.scope ?? "") === String(project ?? "*")
  );
}

function dreamCfgShowErr(msg) {
  const el = $("dream-cfg-err");
  if (!el) return;
  el.textContent = msg || "";
  el.style.display = msg ? "" : "none";
}

function dreamCfgSyncScope() {
  const projectEl = $("dream-cfg-project");
  const modeEl = $("dream-cfg-mode");
  if (!projectEl || !modeEl) return;
  const sinceOpt = modeEl.querySelector('option[value="since_last"]');
  const allowed = dreamCfgHasDeepHistory(projectEl.value || "*");
  if (sinceOpt) sinceOpt.disabled = !allowed;
  if (!allowed && modeEl.value === "since_last") modeEl.value = "all";
  const isRange = modeEl.value === "range";
  if ($("dream-cfg-after-field")) $("dream-cfg-after-field").hidden = !isRange;
  if ($("dream-cfg-before-field")) $("dream-cfg-before-field").hidden = !isRange;
}

function dreamCfgPayload() {
  const project = $("dream-cfg-project")?.value || "*";
  const mode = $("dream-cfg-mode")?.value || "all";
  const payload = { current_project: project, mode };
  const after = localInputToTs($("dream-cfg-after")?.value);
  const before = localInputToTs($("dream-cfg-before")?.value);
  if (mode === "range") {
    if (after != null) payload.after_ts = after;
    if (before != null) payload.before_ts = before;
  }
  // Permission defaults: global prefs only for the all-projects scope; never read
  // across projects; edits stay inside the chosen project.
  payload.allow_global_prefs = project === "*";
  payload.cross_project_read = false;
  payload.modify_current_project = true;
  const modelChoice = $("dream-cfg-model")?.value || "__follow__";
  if (modelChoice && modelChoice !== "__follow__") {
    const [providerId, model] = splitDreamModelKey(modelChoice);
    if (providerId && model) {
      payload.provider_id = providerId;
      payload.model = model;
    }
  }
  const effort = dreamReadEffort("dream-cfg-effort", "dream-cfg-effort-custom");
  if (effort) payload.reasoning_effort = effort;
  const prompt = $("dream-cfg-prompt")?.value.trim();
  if (prompt) payload.custom_prompt = prompt;
  return payload;
}

async function estimateDreamRun() {
  const btn = $("dream-cfg-estimate-btn");
  if (btn) btn.disabled = true;
  dreamCfgShowErr("");
  try {
    const est = await api("/api/dream/estimate", dreamCfgPayload());
    const box = $("dream-cfg-estimate");
    if (box) {
      box.style.display = "";
      const perProject = Object.entries(est.events_by_project || {})
        .map(([name, count]) => `${name}: ${count}`).join(" · ") || "—";
      const availability = est.available === false
        ? `\n${t("不可用：", "Unavailable: ")}${est.error || (est.llm_configured === false ? t("未配置独立模型", "LLM not configured") : t("Dreaming 未启用", "Dreaming disabled"))}`
        : "";
      box.textContent = t(
        `预计事件：${est.events_count ?? 0} 条（${perProject}）\n预计输入：约 ${est.input_tokens ?? 0} tokens，预计批次：${est.estimated_batches ?? 0}（各批条数 ${(est.events_per_batch || []).join("/") || "—"}）\n预计模型调用：${est.estimated_model_calls ?? "—"} / ${est.max_model_calls ?? "—"}，工具调用上限：${est.max_tool_calls ?? "—"}\n上下文预算：${est.context_tokens ?? "—"}，单次输出：${est.max_output_tokens ?? "—"}${est.mode === "since_last" ? `\n上次成功运行：${est.has_previous ? `#${est.previous_run_id ?? "—"}` : t("无", "none")}` : ""}${availability}`,
        `Events: ${est.events_count ?? 0} (${perProject})\nInput: ~${est.input_tokens ?? 0} tokens, batches: ${est.estimated_batches ?? 0} (${(est.events_per_batch || []).join("/") || "—"} events each)\nModel calls: ${est.estimated_model_calls ?? "—"} / ${est.max_model_calls ?? "—"}, tool budget: ${est.max_tool_calls ?? "—"}\nContext budget: ${est.context_tokens ?? "—"}, max output: ${est.max_output_tokens ?? "—"}${est.mode === "since_last" ? `\nPrevious successful run: ${est.has_previous ? `#${est.previous_run_id ?? "—"}` : "none"}` : ""}${availability}`
      );
    }
  } catch (e) {
    dreamCfgShowErr(String(e.message || e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

function closeDreamConfigModal() {
  const modal = $("dream-launch-modal");
  if (!modal || modal.hidden) return;
  modal.classList.remove("on");
  modal.hidden = true;
  modal.setAttribute("aria-hidden", "true");
}

function openDreamConfigModal(seed = {}) {
  const s = seed || {};
  const modal = $("dream-launch-modal");
  const projectEl = $("dream-cfg-project");
  if (!modal || !projectEl) return;
  const providers = dreamEndpoints();
  const active = dreamActiveSelection();
  const projects = (archiveData?.projects || []).map((p) => p.name);
  if (s.project && s.project !== "*" && !projects.includes(s.project)) projects.unshift(s.project);
  const currentProject = s.project || "*";
  const sinceLastAllowed = dreamCfgHasDeepHistory(currentProject);
  const initialMode = (s.mode === "since_last" && !sinceLastAllowed) ? "all" : (s.mode || "all");
  projectEl.innerHTML = `<option value="*">${esc(t("全部项目", "All projects"))}</option>`
    + projects.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join("");
  projectEl.value = currentProject;
  $("dream-cfg-mode").value = initialMode;
  $("dream-cfg-after").value = tsToLocalInput(s.after_ts);
  $("dream-cfg-before").value = tsToLocalInput(s.before_ts);
  $("dream-cfg-prompt").value = s.custom_prompt || lastConfigData?.effective?.dreaming?.custom_prompt || "";
  const modelSel = $("dream-cfg-model");
  if (modelSel) {
    modelSel.innerHTML = `<option value="__follow__">${esc(t("跟随当前设置", "Follow current settings"))} · ${esc(active.label)}</option>`
      + dreamModelOptionsHtml(providers);
    modelSel.value = "__follow__";
  }
  dreamRenderEffort("dream-cfg-effort", "dream-cfg-effort-custom-field", "dream-cfg-effort-custom", "",
    t("跟随当前设置", "Follow current settings"));
  dreamCfgShowErr("");
  const estBox = $("dream-cfg-estimate");
  if (estBox) { estBox.style.display = "none"; estBox.textContent = ""; }
  dreamCfgSyncScope();
  modal.hidden = false;
  modal.removeAttribute("aria-hidden");
  modal.classList.add("on");
  const dialog = $("dream-launch-dialog");
  if (dialog && typeof dialog.focus === "function") dialog.focus();
}

async function dreamLoadEventExcerpts(ids) {
  const unique = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isFinite(x)))];
  const out = [];
  for (const id of unique) {
    try {
      const ev = await api(`/api/mem/events/${encodeURIComponent(id)}`);
      out.push({ id, text: `${ev.kind || ""} · ${ev.text || ""}` });
    } catch {
      out.push({ id, text: t("（无法读取事件）", "(event unavailable)") });
    }
  }
  return out;
}

async function peekDreamEvent(id, container) {
  if (!container) return;
  const key = String(id);
  let box = container.querySelector(`.dream-event-peek[data-peek-id="${key}"]`);
  if (!box) {
    box = document.createElement("div");
    box.className = "dream-evidence-item dream-event-peek";
    box.dataset.peekId = key;
    container.appendChild(box);
  }
  box.textContent = t(`加载事件 #${key}…`, `Loading event #${key}…`);
  try {
    const ev = await api(`/api/mem/events/${encodeURIComponent(key)}`);
    box.textContent = `#${key} · ${ev.kind || ""} · ${when(ev.ts)} · ${ev.project || ""}\n${ev.text || ""}`;
  } catch (e) {
    box.textContent = `#${key} · ${String(e.message || e)}`;
  }
}

function openDreamReviewDialog(run, proposal) {
  const d = run.detail || {};
  const revision = Number(d.revision || 1);
  const op = String(proposal.operation || "").toLowerCase();
  const editableDefault = proposal.applied_text ?? proposal.new_text ?? "";
  openArchiveModal(`${dreamOperationLabel(op)} · ${proposal.file || ""}`, (body) => {
    body.innerHTML = `
      <div class="row" style="gap:8px;margin-bottom:8px;flex-wrap:wrap">
        <span class="pill ${proposal.status === "open" ? "warn" : proposal.status === "applied" ? "ok" : "bad"}">${esc(dreamProposalStatusLabel(proposal.status))}</span>
        <span class="sub">${esc(proposal.scope === "*" ? t("全局", "Global") : proposal.scope)} / ${esc(proposal.file)} / ${esc(proposal.section || "summary")}</span>
        <span class="sub">claim: ${esc(proposal.claim_id || "—")}</span>
        <span class="sub">base v${esc(proposal.base_version ?? "—")}</span>
        <span class="sub">rev ${esc(revision)}</span>
        ${proposal.base_fp ? `<span class="sub" title="${esc(proposal.base_fp)}">${esc(t("基准指纹", "Base fingerprint"))}: ${esc(String(proposal.base_fp).slice(0, 12))}</span>` : ""}
      </div>
      ${proposal.requires_human_review ? `<div class="hint" style="margin:0 0 8px">${esc(t("需要人工审阅：", "Human review required: "))}${esc(proposal.review_reason || proposal.operation)}</div>` : ""}
      ${proposal.reason ? `<div class="sub" style="margin-bottom:8px">${esc(t("理由", "Reason"))}: ${esc(proposal.reason)}</div>` : ""}
      ${proposal.old_text ? `<label class="ems-label">${esc(t("原文本", "Current text"))}</label><div class="archive-doc dream-proposal-old">${esc(proposal.old_text)}</div>` : ""}
      ${dreamDiffBlock(proposal.diff)}
      ${Array.isArray(proposal.merge_claim_ids) && proposal.merge_claim_ids.length ? `<div class="sub" style="margin-bottom:8px">${esc(t("合并来源", "Merge sources"))}: ${esc(proposal.merge_claim_ids.join(", "))}</div>` : ""}
      ${Array.isArray(proposal.parts) && proposal.parts.length ? `<div class="sub" style="margin-bottom:8px">${esc(t("拆分条目", "Split parts"))}: ${esc(proposal.parts.join(" | "))}</div>` : ""}
      <label class="ems-label" for="dream-review-text">${esc(t("接受后的文本（可编辑；删除操作留空即删除）", "Text after accepting (editable; leave empty to delete)"))}</label>
      <textarea id="dream-review-text" class="ems-input" rows="5" style="min-height:110px">${esc(String(editableDefault).replace(/\r\n|\r/g, "\n"))}</textarea>
      <div class="dream-evidence" id="dream-review-evidence" style="margin-top:8px"><div class="sub">${esc(t("证据载入中…", "Loading evidence…"))}</div></div>
      <div class="archive-error" id="dream-review-err" style="display:none"></div>
      <pre class="dream-diff dream-conflict-diff" id="dream-review-conflict" style="display:none"></pre>
      <div class="acts" style="margin-top:12px">
        <button type="button" class="btn" id="dream-review-cancel">${esc(t("取消", "Cancel"))}</button>
        <button type="button" class="btn danger" id="dream-review-reject">${esc(t("拒绝", "Reject"))}</button>
        <button type="button" class="btn" id="dream-review-edit">${esc(t("按编辑文本接受", "Accept edited text"))}</button>
        <button type="button" class="btn primary" id="dream-review-accept">${esc(t("接受原提案", "Accept proposal"))}</button>
      </div>`;
    const errEl = body.querySelector("#dream-review-err");
    const showErr = (msg) => { errEl.textContent = msg || ""; errEl.style.display = msg ? "" : "none"; };
    body.querySelector("#dream-review-cancel").onclick = closeArchiveModal;
    (async () => {
      const supportIds = proposal.support_ids || [];
      const opposeIds = proposal.oppose_ids || [];
      const support = await dreamLoadEventExcerpts(supportIds);
      const oppose = await dreamLoadEventExcerpts(opposeIds);
      const evEl = body.querySelector("#dream-review-evidence");
      if (!evEl) return;
      const rows = [];
      support.forEach((x) => rows.push(`<div class="dream-evidence-item" data-event-id="${x.id}">${esc(t("支持", "Support"))} <button type="button" class="link-btn" data-peek-event="${x.id}">#${x.id}</button>: ${esc(x.text)}</div>`));
      oppose.forEach((x) => rows.push(`<div class="dream-evidence-item" data-event-id="${x.id}">${esc(t("反对", "Oppose"))} <button type="button" class="link-btn" data-peek-event="${x.id}">#${x.id}</button>: ${esc(x.text)}</div>`));
      if ((proposal.verification_reason || "").trim()) rows.push(`<div class="dream-evidence-item">${esc(t("核验说明", "Verification note"))}: ${esc(proposal.verification_reason)}</div>`);
      evEl.innerHTML = rows.join("") || `<div class="sub">${esc(t("没有记录证据 ID。", "No evidence IDs recorded."))}</div>`;
      evEl.querySelectorAll("[data-peek-event]").forEach((btn) => {
        btn.onclick = () => peekDreamEvent(Number(btn.dataset.peekEvent), evEl);
      });
    })();
    const submit = async (decision, btn) => {
      btn.disabled = true;
      showErr("");
      try {
        await api(`/api/dream/runs/${run.id}/apply`, {
          idempotency_key: dreamIdem("apply"),
          revision,
          decisions: [decision],
        });
        closeArchiveModal();
        toast(t("提案已处理", "Proposal resolved"), "ok");
        await refreshDreamRuns();
        await refreshArchive();
        openDreamRunModal(run.id);
      } catch (e) {
        const conflictDiff = e?.data?.latest_diff || "";
        showErr(String(e.message || e));
        const box = body.querySelector("#dream-review-conflict");
        if (box) {
          const extra = [];
          if (e?.data?.conflict) extra.push(t("冲突类型：", "Conflict: ") + e.data.conflict);
          if (e?.data?.claim_baseline != null) extra.push(t("条目基线版本：", "Claim baseline version: ") + e.data.claim_baseline);
          if (e?.data?.current_version != null) extra.push(t("当前版本：", "Current version: ") + e.data.current_version);
          if (e?.data?.scope) extra.push(t("目标：", "Target: ") + `${e.data.scope}/${e.data.file || ""}`);
          if (conflictDiff) {
            box.textContent = `${extra.join(" · ")}${extra.length ? "\n" : ""}${conflictDiff}`;
            box.style.display = "";
          } else if (extra.length) {
            box.textContent = extra.join("\n");
            box.style.display = "";
          } else {
            box.style.display = "none";
          }
        }
        btn.disabled = false;
      }
    };
    body.querySelector("#dream-review-accept").onclick = (e) =>
      submit({ claim_id: proposal.claim_id, action: "accept" }, e.currentTarget);
    body.querySelector("#dream-review-reject").onclick = (e) =>
      submit({ claim_id: proposal.claim_id, action: "reject" }, e.currentTarget);
    body.querySelector("#dream-review-edit").onclick = (e) => {
      const text = body.querySelector("#dream-review-text").value;
      submit({ claim_id: proposal.claim_id, action: "edit", text }, e.currentTarget);
    };
  });
}

function openIncrementalRunModal(runId) {
  openArchiveModal(`Dreaming #${runId}`, (body) => {
    body.innerHTML = `<div class="sub">${esc(t("载入中…", "Loading…"))}</div>`;
    api(`/api/dream/runs/${encodeURIComponent(runId)}`).then((run) => {
      const d = run.detail && typeof run.detail === "object" ? run.detail : {};
      body.innerHTML = `
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <span class="pill ${run.status === "ok" ? "ok" : ["error", "conflict", "cancelled"].includes(run.status) ? "bad" : "warn"}">${esc(dreamStatusLabel(run.status))}</span>
          <span class="sub">${esc(run.kind === "deep" ? "Deep" : "Incremental")} · ${esc(when(run.started_ts))}</span>
          ${run.trigger ? `<span class="sub">${esc(run.trigger)}</span>` : ""}
        </div>
        <label class="ems-label">${esc(t("范围", "Scope"))}</label>
        <div>${esc(dreamScopeLabel(d.scope || { project: run.scope }))}</div>
        ${run.error ? `<label class="ems-label" style="margin-top:8px">${esc(t("错误", "Error"))}</label><div class="archive-error">${esc(run.error)}</div>` : ""}
        <div style="margin-top:10px">${dreamConversationHtml(dreamRunConversation(run), { testId: "run" })}</div>
        <label class="ems-label" style="margin-top:8px">${esc(t("运行详情", "Run detail"))}</label>
        <pre class="dream-diff">${esc(JSON.stringify(d, null, 2))}</pre>`;
    }).catch((e) => {
      body.innerHTML = `<div class="archive-error">${esc(String(e.message || e))}</div>`;
    });
  });
}

function openDreamRunModal(runId) {
  openArchiveModal(`Deep Dreaming #${runId}`, (body) => {
    body.innerHTML = `<div class="sub">${esc(t("载入中…", "Loading…"))}</div>`;
    (async () => {
      let run;
      try { run = await api(`/api/dream/runs/${encodeURIComponent(runId)}`); }
      catch (e) { body.innerHTML = `<div class="archive-error">${esc(String(e.message || e))}</div>`; return; }
      const d = run.detail || {};
      const proposals = d.proposals || [];
      const revision = Number(d.revision || 1);
      const appliedCount = Number(d.applied_count || 0);
      const openProposals = proposals.filter((p) => p.status === "open");
      const openCount = openProposals.length;
      const rejectedCount = proposals.filter((p) => p.status === "rejected").length;
      const findings = d.findings || [];
      const verifications = d.verifications || [];
      const verifiedCount = verifications.filter((v) =>
        ["applied", "confirmed", "deep_verified", "verified"].includes(String(v.status || "")) || v.verified === true
      ).length;
      const conflicts = [...(d.conflicts || []), ...(d.verification_conflicts || [])].filter(
        (item, idx, arr) => arr.findIndex((x) => JSON.stringify(x) === JSON.stringify(item)) === idx
      );
      const autoConflicts = d.auto_apply_conflicts || [];
      const busy = run.status === "running";
      const resumable = !busy && !(run.status === "ok" && d.stage_b_done) && !d.cancelled;
      const renderEventIds = (ids) => (ids || []).length
        ? (ids || []).map((id) => `<button type="button" class="link-btn" data-peek-event="${esc(id)}">#${esc(id)}</button>`).join(" ")
        : "—";
      const renderConflict = (item) => `<div class="dream-proposal">
          <div class="dream-proposal-head"><strong>${esc(t("冲突", "Conflict"))}</strong>${item.claim_id ? `<span class="sub">claim: ${esc(item.claim_id)}</span>` : ""}${item.reason ? `<span class="sub">${esc(item.reason)}</span>` : ""}</div>
          <div class="sub">${esc(t("基准版本", "Baseline"))}: v${esc(item.base_version ?? "—")} · ${esc(t("当前版本", "Current"))}: v${esc(item.current_version ?? "—")}${item.scope ? ` · ${esc(item.scope)}/${esc(item.file || "")}` : ""}</div>
          ${item.latest_diff ? `<pre class="dream-diff">${esc(item.latest_diff)}</pre>` : ""}
        </div>`;
      const renderProposal = (p) => `
          <div class="dream-proposal" data-proposal-id="${esc(p.claim_id || "")}">
            <div class="dream-proposal-head">
              ${p.status === "open" ? `<input type="checkbox" class="dream-proposal-check ems-check-input" data-proposal-check="${esc(p.claim_id || "")}" aria-label="选择提案">` : ""}
              <strong>${esc(dreamOperationLabel(p.operation))} · ${esc(p.file || "")}</strong>
              <span class="pill ${p.status === "open" ? "warn" : p.status === "applied" ? "ok" : p.status === "rejected" ? "bad" : ""}">${esc(dreamProposalStatusLabel(p.status))}</span>
              <span class="sub">${esc(p.scope === "*" ? t("全局", "Global") : p.scope)} / ${esc(p.section || "summary")}</span>
              <span class="sub">claim: ${esc(p.claim_id || "—")}</span>
              <span class="sub">base v${esc(p.base_version ?? "—")}</span>
              ${p.base_fp ? `<span class="sub" title="${esc(p.base_fp)}">fp ${esc(String(p.base_fp).slice(0, 10))}</span>` : ""}
              ${p.auto_commit ? `<span class="pill ok">${esc(t("自动应用", "auto"))}</span>` : ""}
              ${p.requires_human_review ? `<span class="pill warn">${esc(t("人工审阅", "review"))}</span>` : ""}
            </div>
            ${p.old_text ? `<div class="dream-proposal-text dream-proposal-old">${esc(p.old_text)}</div>` : ""}
            ${String(p.new_text || "") ? `<div class="dream-proposal-text dream-proposal-new">${esc(p.new_text)}</div>` : `<div class="sub">${esc(t("（删除该条目）", "(delete this entry)"))}</div>`}
            ${p.diff ? `<details class="advanced"><summary>${esc(t("差异", "Diff"))}</summary><pre class="dream-diff">${esc(p.diff)}</pre></details>` : ""}
            ${p.reason ? `<div class="sub">${esc(t("理由", "Reason"))}: ${esc(p.reason)}</div>` : ""}
            ${p.review_reason ? `<div class="sub">${esc(t("审核说明", "Review note"))}: ${esc(p.review_reason)}</div>` : ""}
            <div class="sub">${esc(t("支持证据", "Support"))}: ${renderEventIds(p.support_ids)} · ${esc(t("反对证据", "Oppose"))}: ${renderEventIds(p.oppose_ids)}</div>
            <div class="dream-actions">
              ${p.status === "open" ? `
                <button type="button" class="btn primary" data-proposal-quick="accept" data-claim-id="${esc(p.claim_id || "")}">${esc(t("接受", "Accept"))}</button>
                <button type="button" class="btn danger" data-proposal-quick="reject" data-claim-id="${esc(p.claim_id || "")}">${esc(t("拒绝", "Reject"))}</button>
                <button type="button" class="btn" data-review-claim="${esc(p.claim_id || "")}">${esc(t("审阅 / 编辑", "Review / edit"))}</button>` : ""}
            </div>
          </div>`;
      const renderVerification = (v) => `<div class="dream-proposal">
          <div class="dream-proposal-head">
            <span class="pill ${["applied", "confirmed", "deep_verified", "verified"].includes(String(v.status || "")) || v.verified === true ? "ok" : "warn"}">${esc(dreamVerificationStatusLabel(v.status))}</span>
            <span class="sub">claim: ${esc(v.claim_id || "—")} · base v${esc(v.base_version ?? "—")}</span>
            <span class="sub">${esc(v.scope || "")}/${esc(v.file || "")}</span>
          </div>
          ${v.reason ? `<div class="sub">${esc(v.reason)}</div>` : ""}
          <div class="sub">${esc(t("关联事件", "Evidence events"))}: ${renderEventIds(v.event_ids)}</div>
        </div>`;
      body.innerHTML = `
        <div class="row" style="gap:8px;margin-bottom:8px;flex-wrap:wrap">
          <span class="pill ${run.status === "ok" ? "ok" : ["error", "cancelled", "conflict"].includes(run.status) ? "bad" : "warn"}">${esc(dreamStatusLabel(run.status))}</span>
          <span class="sub">${esc(dreamScopeLabel(d.scope || { project: run.scope }))}</span>
          <span class="sub">${esc(when(run.started_ts))} → ${esc(run.finished_ts ? when(run.finished_ts) : "—")}</span>
          <span class="sub">rev ${esc(revision)}</span>
          ${d.stage ? `<span class="sub">stage ${esc(d.stage)}</span>` : ""}
          ${d.baseline_fp ? `<span class="sub" title="${esc(d.baseline_fp)}">${esc(t("基准指纹", "Baseline"))} ${esc(String(d.baseline_fp).slice(0, 12))}</span>` : ""}
        </div>
        ${run.error ? `<div class="archive-error">${esc(run.error)}</div>` : ""}
        ${autoConflicts.length ? `<div class="archive-error">${esc(t("自动应用冲突：", "Auto-apply conflicts: "))}${esc(autoConflicts.join("; "))}</div>` : ""}
        <div class="dream-summary-grid">
          <div class="setup-box"><div class="sub">${esc(t("事件", "Events"))}</div><strong>${Number(d.events_read || 0)} / ${Number(d.events_total || 0)}</strong></div>
          <div class="setup-box"><div class="sub">${esc(t("发现", "Findings"))}</div><strong>${findings.length}</strong></div>
          <div class="setup-box"><div class="sub">${esc(t("核验已确认", "Verified"))}</div><strong>${verifiedCount}</strong></div>
          <div class="setup-box"><div class="sub">${esc(t("待审阅", "Open"))}</div><strong>${openCount}</strong></div>
          <div class="setup-box"><div class="sub">${esc(t("已接受", "Applied"))}</div><strong>${appliedCount}</strong></div>
          <div class="setup-box"><div class="sub">${esc(t("已拒绝", "Rejected"))}</div><strong>${rejectedCount}</strong></div>
          <div class="setup-box"><div class="sub">${esc(t("模型 / 工具", "Model / tools"))}</div><strong>${Number(d.model_calls_total || 0)} / ${Number(d.tool_calls_total || 0)}</strong></div>
        </div>
        ${findings.length ? `<details class="advanced" style="margin-bottom:8px"><summary>${esc(t("Stage A 发现", "Stage A findings"))} (${findings.length})</summary><div class="archive-doc">${findings.map((f) => `<div>• ${esc(f.statement || f.text || "")} <span class="sub">[${esc((f.event_ids || []).join(", "))}]</span></div>`).join("")}</div></details>` : ""}
        ${(d.key_points || []).length ? `<details class="advanced" style="margin-bottom:8px"><summary>${esc(t("要点与待查问题", "Key points & open questions"))}</summary><div class="archive-doc">${esc((d.key_points || []).join("\n"))}${(d.open_questions || []).length ? `\n${esc(t("待查问题", "Open questions"))}:\n${esc((d.open_questions || []).join("\n"))}` : ""}</div></details>` : ""}
        ${(d.followups || []).length ? `<details class="advanced" style="margin-bottom:8px"><summary>${esc(t("Follow-up 记录", "Follow-ups"))} (${(d.followups || []).length})</summary><div class="archive-doc">${d.followups.map((f) => `${esc(t("问", "Q"))}: ${esc(f.question || "")}\n${esc(t("答", "A"))}: ${esc(f.answer || "—")}`).join("\n\n")}</div></details>` : ""}
        <div style="margin-bottom:10px">${dreamConversationHtml(dreamRunConversation(run), { testId: "run" })}</div>
        <div id="dream-run-peek" class="dream-evidence" style="margin-bottom:8px"></div>
        <h3 style="margin:10px 0 6px;font-size:14px">${esc(t("核验结果", "Verification results"))} (${verifications.length})</h3>
        <div id="dream-run-verifications">${verifications.length ? verifications.map(renderVerification).join("") : `<div class="sub">${esc(t("本轮没有核验结果。", "No verification results in this run."))}</div>`}</div>
        ${conflicts.length ? `<h3 style="margin:10px 0 6px;font-size:14px">${esc(t("冲突", "Conflicts"))} (${conflicts.length})</h3><div id="dream-run-conflicts">${conflicts.map(renderConflict).join("")}</div>` : ""}
        <h3 style="margin:10px 0 6px;font-size:14px">${esc(t("修改提案", "Change proposals"))} (${proposals.length})</h3>
        <div id="dream-run-proposals">${proposals.length ? proposals.map(renderProposal).join("") : `<div class="sub">${esc(t("本轮没有产生提案。", "No proposals in this run."))}</div>`}</div>
        ${openCount > 0 ? `<div class="dream-actions" style="margin-top:8px">
          <label class="ems-check" style="margin:0"><input type="checkbox" id="dream-select-all" class="ems-check-input" style="width:auto"> ${esc(t("全选", "Select all"))}</label>
          <button type="button" class="btn primary" id="dream-batch-accept-selected">${esc(t("接受所选", "Accept selected"))}</button>
          <button type="button" class="btn" id="dream-batch-accept-all">${esc(t("接受全部", "Accept all"))}</button>
          <button type="button" class="btn danger" id="dream-batch-reject-selected">${esc(t("拒绝所选", "Reject selected"))}</button>
          <button type="button" class="btn danger" id="dream-batch-reject-all">${esc(t("拒绝全部", "Reject all"))}</button>
        </div>` : ""}
        <div class="dream-actions" style="margin-top:10px">
          ${resumable ? `<button type="button" class="btn" id="dream-run-resume">${esc(t("继续运行", "Resume run"))}</button>` : ""}
          ${appliedCount > 0 ? `<button type="button" class="btn danger" id="dream-run-rollback">${esc(t("回滚已应用更改", "Roll back applied changes"))}</button>` : ""}
          <button type="button" class="btn" id="dream-run-followup">${esc(t("Follow-up 追问", "Follow-up"))}</button>
          <button type="button" class="btn" id="dream-run-rerun">${esc(t("重跑", "Re-run"))}</button>
          <span class="spacer"></span>
          <button type="button" class="btn" id="dream-run-close">${esc(t("关闭", "Close"))}</button>
        </div>
        <div class="archive-error" id="dream-run-err" style="display:none"></div>
        <pre class="dream-diff dream-conflict-diff" id="dream-run-conflict-diff" style="display:none"></pre>`;
      const errEl = body.querySelector("#dream-run-err");
      const conflictBox = body.querySelector("#dream-run-conflict-diff");
      const showErr = (msg, data) => {
        errEl.textContent = msg || "";
        errEl.style.display = msg ? "" : "none";
        if (conflictBox) {
          const diff = data?.latest_diff || "";
          const extras = [];
          if (data?.conflict) extras.push(t("冲突类型：", "Conflict: ") + data.conflict);
          if (data?.claim_baseline) extras.push(t("基准：", "Baseline: ") + String(data.claim_baseline));
          if (data?.current_version != null) extras.push(t("当前版本：", "Current: ") + data.current_version);
          if (data?.scope) extras.push(t("目标：", "Target: ") + `${data.scope}/${data.file || ""}`);
          if (diff || extras.length) {
            conflictBox.textContent = [extras.join(" · "), diff].filter(Boolean).join("\n");
            conflictBox.style.display = "";
          } else {
            conflictBox.style.display = "none";
          }
        }
      };
      const peek = (id) => peekDreamEvent(id, body.querySelector("#dream-run-peek"));
      body.querySelectorAll("[data-peek-event]").forEach((btn) => {
        btn.onclick = () => peek(btn.dataset.peekEvent);
      });
      const applyDecisions = async (decisions, triggerBtn) => {
        if (!decisions.length) { showErr(t("请先选择至少一个待审阅提案。", "Select at least one open proposal first.")); return; }
        if (triggerBtn) triggerBtn.disabled = true;
        showErr("");
        try {
          await api(`/api/dream/runs/${run.id}/apply`, {
            idempotency_key: dreamIdem("apply"),
            revision,
            decisions,
          });
          toast(t("提案已处理", "Proposals resolved"), "ok");
          await refreshDreamRuns();
          await refreshArchive();
          openDreamRunModal(run.id);
        } catch (e) {
          showErr(String(e.message || e), e?.data);
          if (triggerBtn) triggerBtn.disabled = false;
        }
      };
      const selectedClaims = () => [...body.querySelectorAll("[data-proposal-check]:checked")]
        .map((el) => el.dataset.proposalCheck).filter(Boolean);
      body.querySelectorAll("[data-proposal-quick]").forEach((btn) => {
        btn.onclick = () => applyDecisions(
          [{ claim_id: btn.dataset.claimId, action: btn.dataset.proposalQuick }], btn);
      });
      body.querySelectorAll("[data-review-claim]").forEach((btn) => {
        btn.onclick = () => {
          const p = proposals.find((x) => String(x.claim_id) === btn.dataset.reviewClaim);
          if (p) openDreamReviewDialog(run, p);
        };
      });
      const selectAll = body.querySelector("#dream-select-all");
      if (selectAll) selectAll.onchange = () => {
        body.querySelectorAll("[data-proposal-check]").forEach((cb) => { cb.checked = selectAll.checked; });
      };
      const batchBtn = (id, handler) => {
        const btn = body.querySelector(id);
        if (btn) btn.onclick = () => handler(btn);
      };
      batchBtn("#dream-batch-accept-selected", (btn) => {
        const ids = selectedClaims();
        applyDecisions(ids.map((cid) => ({ claim_id: cid, action: "accept" })), btn);
      });
      batchBtn("#dream-batch-accept-all", (btn) =>
        applyDecisions(openProposals.map((p) => ({ claim_id: p.claim_id, action: "accept" })), btn));
      batchBtn("#dream-batch-reject-selected", (btn) => {
        const ids = selectedClaims();
        applyDecisions(ids.map((cid) => ({ claim_id: cid, action: "reject" })), btn);
      });
      batchBtn("#dream-batch-reject-all", (btn) =>
        applyDecisions(openProposals.map((p) => ({ claim_id: p.claim_id, action: "reject" })), btn));
      body.querySelector("#dream-run-close").onclick = closeArchiveModal;
      body.querySelector("#dream-run-followup").onclick = () => openDreamFollowupDialog(run);
      body.querySelector("#dream-run-rerun").onclick = () => {
        closeArchiveModal();
        openDreamConfigModal(d.scope || {});
      };
      const rollbackBtn = body.querySelector("#dream-run-rollback");
      if (rollbackBtn) rollbackBtn.onclick = async () => {
        if (!window.confirm(t("回滚本轮已应用的更改？", "Roll back the applied changes from this run?"))) return;
        rollbackBtn.disabled = true;
        try {
          await api(`/api/dream/runs/${run.id}/rollback`, { idempotency_key: dreamIdem("rollback") });
          toast(t("已回滚", "Rolled back"), "ok");
          await refreshDreamRuns();
          await refreshArchive();
          openDreamRunModal(run.id);
        } catch (e) { showErr(String(e.message || e), e?.data); rollbackBtn.disabled = false; }
      };
      const resumeBtn = body.querySelector("#dream-run-resume");
      if (resumeBtn) resumeBtn.onclick = async () => {
        resumeBtn.disabled = true;
        try {
          const updated = await api(`/api/dream/runs/${run.id}/resume`, {});
          dreamCurrentRun = updated;
          toast(t("已继续 Deep Dreaming", "Deep Dreaming resumed"), "ok");
          await refreshDreamRuns();
          await refreshArchive();
          openDreamRunModal(run.id);
        } catch (e) { showErr(String(e.message || e), e?.data); resumeBtn.disabled = false; }
      };
    })();
  });
}

function openDreamFollowupDialog(run) {
  const d = run.detail || {};
  const history = d.followups || [];
  const revision = Number(d.revision || 1);
  const openProposals = (d.proposals || []).filter((p) => p.status === "open");
  openArchiveModal(`Deep Dreaming #${run.id} · Follow-up`, (body) => {
    body.innerHTML = `
      <div class="sub" style="margin-bottom:8px">${esc(t("沿用本轮的范围、预算与权限，在隔离工作区中继续读取只读记忆并重新生成提案。", "Reuses this run's scope, budget and permissions in an isolated workspace, reads memory read-only and regenerates proposals."))}</div>
      <div class="hint" style="margin:0 0 8px">${esc(t(
        `当前修订：rev ${revision} · 基线指纹：${d.baseline_fp ? String(d.baseline_fp).slice(0, 12) : "—"} · 待审阅提案：${openProposals.length} 个。Follow-up 会基于当前修订生成新的提案版本。`,
        `Current revision: rev ${revision} · Baseline fingerprint: ${d.baseline_fp ? String(d.baseline_fp).slice(0, 12) : "—"} · Open proposals: ${openProposals.length}. Follow-up creates a new proposal revision.`
      ))}</div>
      ${history.length ? `<div class="archive-doc">${history.map((f) => `${esc(t("问", "Q"))}: ${esc(f.question || "")}\n${esc(t("答", "A"))}: ${esc(f.answer || "—")}`).join("\n\n")}</div>` : ""}
      <label class="ems-label" for="dream-followup-question">${esc(t("追问内容", "Follow-up question"))}</label>
      <textarea id="dream-followup-question" class="ems-input" rows="4" style="min-height:90px" placeholder="${esc(t("例如：请重点核对最近一次纠正是否互相矛盾", "e.g. Check whether the latest corrections conflict"))}"></textarea>
      <div class="archive-error" id="dream-followup-err" style="display:none"></div>
      <div class="acts" style="margin-top:12px">
        <button type="button" class="btn" id="dream-followup-cancel">${esc(t("取消", "Cancel"))}</button>
        <button type="button" class="btn primary" id="dream-followup-send">${esc(t("发送并重跑验证", "Send & re-verify"))}</button>
      </div>`;
    const errEl = body.querySelector("#dream-followup-err");
    body.querySelector("#dream-followup-cancel").onclick = closeArchiveModal;
    body.querySelector("#dream-followup-send").onclick = async (e) => {
      const question = body.querySelector("#dream-followup-question").value.trim();
      if (!question) { errEl.textContent = t("请输入追问内容。", "Enter a follow-up question."); errEl.style.display = ""; return; }
      if (openProposals.length && !window.confirm(t(
        `当前有 ${openProposals.length} 个待审阅提案。继续会基于 rev ${revision} 生成新版本，并让旧版本的待审阅提案失效。确定继续？`,
        `${openProposals.length} proposal(s) are still open. Continuing creates a new revision from rev ${revision} and supersedes the old open proposals. Continue?`
      ))) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      errEl.style.display = "none";
      try {
        const updated = await api(`/api/dream/runs/${run.id}/followup`, {
          revision, question,
        });
        dreamCurrentRun = updated;
        closeArchiveModal();
        toast(t("Follow-up 已生成新提案版本", "Follow-up produced a new proposal revision"), "ok");
        await refreshDreamRuns();
        openDreamRunModal(updated.id ?? run.id);
      } catch (err) {
        errEl.textContent = String(err.message || err);
        errEl.style.display = "";
        btn.disabled = false;
      }
    };
  });
}

const DREAM_EFFORT_PRESETS = [
  ["off", "关闭（不推理）", "Off (no reasoning)"],
  ["low", "low", "low"],
  ["medium", "medium", "medium"],
  ["high", "high", "high"],
  ["xhigh", "xhigh", "xhigh"],
  ["max", "max", "max"],
];
const DREAM_PROTOCOL_OPTIONS = [
  ["openai-chat", "OpenAI Chat"],
  ["openai-responses", "OpenAI Responses"],
  ["anthropic", "Anthropic"],
];
const DREAM_MODEL_SEP = "::";
const DREAM_DEFAULT_PATHS = {
  "openai-chat": "/v1/chat/completions",
  "openai-responses": "/v1/responses",
  "anthropic": "/v1/messages",
};
let dreamProviderDraft = null;

function dreamCfgData() {
  return lastConfigData?.effective?.dreaming || {};
}

function dreamEndpoints() {
  const list = dreamCfgData().providers;
  return Array.isArray(list) ? list : [];
}

function dreamProviderById(id, providers = dreamEndpoints()) {
  return providers.find((p) => String(p?.id || "") === String(id || "")) || null;
}

function dreamProviderName(p) {
  return String(p?.name || p?.id || "");
}

function dreamProviderModels(p) {
  return Array.isArray(p?.models) ? p.models.map((m) => String(m || "")).filter(Boolean) : [];
}

function dreamModelKey(providerId, model) {
  return `${providerId}${DREAM_MODEL_SEP}${model}`;
}

function splitDreamModelKey(key) {
  const raw = String(key || "");
  const idx = raw.indexOf(DREAM_MODEL_SEP);
  if (idx < 0) return ["", ""];
  return [raw.slice(0, idx), raw.slice(idx + DREAM_MODEL_SEP.length)];
}

function dreamModelOptionsHtml(providers) {
  return (providers || []).map((p) => {
    const models = dreamProviderModels(p);
    if (!models.length) {
      return `<optgroup label="${esc(dreamProviderName(p))}"><option value="" disabled>${esc(t("（未配置模型）", "(no models)"))}</option></optgroup>`;
    }
    return `<optgroup label="${esc(dreamProviderName(p))}">`
      + models.map((m) => `<option value="${esc(dreamModelKey(p.id, m))}">${esc(`${dreamProviderName(p)} · ${m}`)}</option>`).join("")
      + `</optgroup>`;
  }).join("");
}

function dreamActiveSelection() {
  const providers = dreamEndpoints();
  const llm = dreamCfgData().llm || {};
  const providerId = String(llm.provider_id || "");
  const provider = providerId ? dreamProviderById(providerId, providers) : null;
  const model = String(llm.model || "");
  let key = "";
  let label = "";
  if (provider) {
    key = dreamModelKey(provider.id, model || dreamProviderModels(provider)[0] || "");
    label = `${dreamProviderName(provider)} · ${model || dreamProviderModels(provider)[0] || ""}`;
  } else if (model) {
    label = `${model}${llm.base_url ? ` @ ${llm.base_url}` : ""}`;
  } else {
    label = t("未配置独立模型", "not configured");
  }
  return { providers, provider, key, label, model, providerId, llm };
}

function dreamDeepLabel(d, providers = dreamEndpoints()) {
  const deep = d?.deep_llm;
  if (!deep) return t("跟随当前生效模型", "Follow current model");
  const provider = deep.provider_id ? dreamProviderById(deep.provider_id, providers) : null;
  if (provider) {
    const model = deep.model || dreamProviderModels(provider)[0] || "";
    return `${dreamProviderName(provider)} · ${model}`;
  }
  const model = deep.model || t("未配置独立模型", "not configured");
  return `${model}${deep.base_url ? ` @ ${deep.base_url}` : ""}`;
}

function dreamSavedSection() {
  const saved = lastConfigData?.overrides?.dreaming;
  return saved && typeof saved === "object" ? saved : null;
}

function dreamCurrentEffort(llm) {
  const saved = dreamSavedSection();
  const savedLlm = saved && saved.llm && typeof saved.llm === "object" ? saved.llm : null;
  if (savedLlm && Object.prototype.hasOwnProperty.call(savedLlm, "reasoning_effort")) {
    return String(savedLlm.reasoning_effort || "");
  }
  return String(llm?.reasoning_effort || "");
}

function dreamDeepEffort(d) {
  const saved = dreamSavedSection();
  const savedDeep = saved && saved.deep_llm && typeof saved.deep_llm === "object" ? saved.deep_llm : null;
  if (savedDeep && Object.prototype.hasOwnProperty.call(savedDeep, "reasoning_effort")) {
    return String(savedDeep.reasoning_effort || "");
  }
  return String(d?.deep_llm?.reasoning_effort || "");
}

function dreamRenderEffort(selectId, customFieldId, customInputId, current, followLabel) {
  const sel = $(selectId);
  if (!sel) return;
  const eff = String(current || "").trim();
  const isCustom = Boolean(eff) && !DREAM_EFFORT_PRESETS.some(([value]) => value === eff);
  sel.innerHTML = `<option value="">${esc(followLabel)}</option>`
    + DREAM_EFFORT_PRESETS.map(([value, zh, en]) => `<option value="${esc(value)}">${esc(t(zh, en))}</option>`).join("")
    + `<option value="__custom__">${esc(t("自定义…", "Custom…"))}</option>`;
  sel.value = isCustom ? "__custom__" : (eff || "");
  if (sel.selectedIndex < 0) sel.value = "";
  const field = $(customFieldId);
  const input = $(customInputId);
  if (field) field.hidden = sel.value !== "__custom__";
  if (input) input.value = sel.value === "__custom__" ? eff : "";
}

function dreamToggleEffortCustom(selectId, customFieldId) {
  const sel = $(selectId);
  const field = $(customFieldId);
  if (!sel || !field) return;
  const custom = sel.value === "__custom__";
  field.hidden = !custom;
  if (custom) {
    const input = field.querySelector("input");
    if (input && typeof input.focus === "function") input.focus();
  }
}

function dreamReadEffort(selectId, customInputId) {
  const value = $(selectId)?.value || "";
  if (value === "__custom__") return String($(customInputId)?.value || "").trim();
  return value;
}

function dreamDefaultPath(protocol) {
  return DREAM_DEFAULT_PATHS[protocol] || DREAM_DEFAULT_PATHS["openai-chat"];
}

function syncDreamingSelectionUI() {
  const providers = dreamEndpoints();
  const sel = $("dreaming-model-select");
  const legacy = !providers.length || !sel || !sel.value || sel.value === "__legacy__";
  if ($("dreaming-legacy-fields")) $("dreaming-legacy-fields").hidden = !legacy;
  if ($("dreaming-provider-advanced-hint")) $("dreaming-provider-advanced-hint").hidden = legacy;
}

function renderDreamingProviderSummary() {
  const el = $("dreaming-provider-summary");
  if (!el) return;
  const providers = dreamEndpoints();
  el.textContent = providers.length
    ? t(`${providers.length} 个端点 · 点击「管理模型与端点」新增、编辑或删除`, `${providers.length} endpoint(s) · choose “Manage models & endpoints” to add, edit, or delete`)
    : t("尚未配置端点，正在使用下方直连接口", "No endpoints configured; using the direct API below");
}

function renderDreamingModelSelect(d, providers) {
  const sel = $("dreaming-model-select");
  if (!sel) return;
  const active = dreamActiveSelection();
  const opts = [];
  let selected = "__legacy__";
  if (!providers.length) {
    opts.push(`<option value="__legacy__">${esc(t("未配置端点（使用下方直连接口）", "No endpoints (using direct API below)"))}</option>`);
  } else {
    opts.push(dreamModelOptionsHtml(providers));
    if (active.provider) {
      const model = active.model || dreamProviderModels(active.provider)[0] || "";
      const key = dreamModelKey(active.provider.id, model);
      if (model && !dreamProviderModels(active.provider).includes(model)) {
        opts.push(`<option value="${esc(key)}">${esc(`${dreamProviderName(active.provider)} · ${model}`)}</option>`);
      }
      selected = key;
    }
    opts.push(`<option value="__legacy__">${esc(t("直连接口（不使用端点）", "Direct API (no endpoint)"))}</option>`);
  }
  sel.innerHTML = opts.join("");
  sel.value = selected;
  if (sel.selectedIndex < 0) sel.value = "__legacy__";
  syncDreamingSelectionUI();
}

function renderDreamingDeepSelect(d, providers) {
  const sel = $("dreaming-deep-model");
  if (!sel) return;
  const deep = d.deep_llm;
  const opts = [`<option value="__follow__">${esc(t("跟随当前生效模型", "Follow current model"))}</option>`];
  opts.push(dreamModelOptionsHtml(providers));
  let selected = "__follow__";
  if (deep) {
    const provider = deep.provider_id ? dreamProviderById(deep.provider_id, providers) : null;
    if (provider) {
      const model = deep.model || dreamProviderModels(provider)[0] || "";
      const key = dreamModelKey(provider.id, model);
      if (model && !dreamProviderModels(provider).includes(model)) {
        opts.push(`<option value="${esc(key)}">${esc(`${dreamProviderName(provider)} · ${model}`)}</option>`);
      }
      selected = key;
    } else {
      opts.push(`<option value="__legacy_deep__">${esc(`${t("直连模型", "Direct model")} · ${deep.model || "—"}${deep.base_url ? ` @ ${deep.base_url}` : ""}`)}</option>`);
      selected = "__legacy_deep__";
    }
  }
  sel.innerHTML = opts.join("");
  sel.value = selected;
  if (sel.selectedIndex < 0) sel.value = "__follow__";
}

function dreamBudgetFields() {
  const old = dreamCfgData().llm || {};
  const num = (id, fallback) => {
    const el = $(id);
    const value = el ? Number(el.value) : NaN;
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    max_model_calls: Math.max(1, Math.round(num("dreaming-max-model-calls", old.max_model_calls ?? 20))),
    max_tool_calls: Math.max(0, Math.round(num("dreaming-max-tool-calls", old.max_tool_calls ?? 30))),
  };
}

function dreamLegacyLlmFields(effort) {
  const old = dreamCfgData().llm || {};
  const protocol = DREAM_PROTOCOL_OPTIONS.some(([value]) => value === $("dreaming-protocol")?.value)
    ? $("dreaming-protocol").value
    : (old.protocol || "openai-chat");
  return {
    base_url: ($("dreaming-base-url")?.value || "").trim(),
    protocol,
    model: ($("dreaming-model")?.value || "").trim(),
    api_key_env: ($("dreaming-api-key-env")?.value || "").trim(),
    reasoning_effort: effort,
    ...dreamBudgetFields(),
  };
}

function dreamBuildLlmPayload() {
  const providers = dreamEndpoints();
  const choice = $("dreaming-model-select")?.value || "__legacy__";
  const effort = dreamReadEffort("dreaming-effort", "dreaming-effort-custom");
  if (providers.length && choice && choice !== "__legacy__") {
    const [providerId, model] = splitDreamModelKey(choice);
    const provider = dreamProviderById(providerId, providers);
    if (provider) {
      return {
        provider_id: provider.id,
        model: model || "",
        reasoning_effort: effort,
        ...dreamBudgetFields(),
      };
    }
  }
  const legacy = dreamLegacyLlmFields(effort);
  legacy.provider_id = "";
  return legacy;
}

function dreamBuildDeepPayload(activeLlm) {
  const providers = dreamEndpoints();
  const choice = $("dreaming-deep-model")?.value || "__follow__";
  const effort = dreamReadEffort("dreaming-deep-effort", "dreaming-deep-effort-custom");
  if (choice === "__follow__") {
    if (!effort) return null;
    return { ...activeLlm, reasoning_effort: effort };
  }
  if (choice === "__legacy_deep__") {
    const oldDeep = dreamCfgData().deep_llm || {};
    const base = { ...oldDeep };
    delete base.api_key;
    delete base.has_api_key;
    base.provider_id = "";
    base.reasoning_effort = effort;
    return base;
  }
  const [providerId, model] = splitDreamModelKey(choice);
  const provider = dreamProviderById(providerId, providers);
  if (!provider) return effort ? { ...activeLlm, reasoning_effort: effort } : null;
  return {
    provider_id: provider.id,
    model: model || "",
    reasoning_effort: effort,
    ...dreamBudgetFields(),
  };
}

function renderDreamingModelList(d, providers) {
  const list = $("dreaming-model-list");
  if (!list) return;
  if (!providers || !providers.length) {
    list.hidden = true;
    list.innerHTML = "";
    return;
  }
  list.hidden = false;
  const activeKey = $("dreaming-model-select")?.value || "";
  const deepKey = $("dreaming-deep-model")?.value || "__follow__";
  const entries = [];
  for (const p of providers) {
    for (const model of dreamProviderModels(p)) {
      const value = dreamModelKey(p.id, model);
      entries.push({
        value,
        provider: p,
        model,
        isRegular: value === activeKey,
        isDeep: deepKey !== "__follow__" && value === deepKey,
      });
    }
  }
  if (!entries.length) {
    list.innerHTML = `<div class="hint" style="margin:2px 0 4px">${esc(t("尚未配置梦境整理模型，请点击右上角「管理模型与端点」添加。", "No dreaming models configured yet. Click \"Manage models & endpoints\" to add one."))}</div>`;
    return;
  }
  const activeEntries = entries.filter((e) => e.isRegular || e.isDeep).sort((a, b) => (a.isRegular ? -1 : 1) - (b.isRegular ? -1 : 1));
  const otherEntries = entries.filter((e) => !e.isRegular && !e.isDeep);
  list.innerHTML = "";

  const appendRow = (entry, active) => {
    const row = document.createElement("div");
    row.className = `ems-node-row${active ? "" : " is-disabled"}`;
    row.dataset.dreamModelRow = entry.value;
    row.dataset.active = String(active);
    const meta = [entry.provider.protocol, entry.provider.base_url].filter(Boolean).join(" · ");
    row.innerHTML = `
      <button type="button" class="ems-node-main" data-act="open-providers">
        <span class="ems-node-title">
          <strong>${esc(dreamProviderName(entry.provider))} · ${esc(entry.model)}</strong>
          ${entry.isRegular ? `<span class="ems-node-badge strong">${esc(t("常规", "Regular"))}</span>` : ""}
          ${entry.isDeep ? `<span class="ems-node-badge">${esc(t("深度", "Deep"))}</span>` : ""}
        </span>
        <span class="ems-node-meta">${esc(meta)}</span>
      </button>
      <div class="ems-node-slide">
        ${!entry.isRegular ? `<button type="button" class="btn primary" data-act="set-regular">${esc(t("设为常规", "Set regular"))}</button>` : ""}
        <button type="button" class="btn" data-act="set-deep"${entry.isDeep ? ` title="${esc(t("取消独立深度模型，改回沿用常规模型", "Clear dedicated deep model and follow regular"))}"` : ""}>${esc(t(entry.isDeep ? "取消深度" : "设为深度", entry.isDeep ? "Clear deep" : "Set deep"))}</button>
      </div>`;
    row.querySelector('[data-act="open-providers"]').onclick = () => {
      if ($("dreaming-providers-btn")) $("dreaming-providers-btn").click();
    };
    const setReg = row.querySelector('[data-act="set-regular"]');
    if (setReg) {
      setReg.onclick = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        if ($("dreaming-model-select")) {
          $("dreaming-model-select").value = entry.value;
          syncDreamingSelectionUI();
        }
        saveDreamingConfig({ quiet: true });
      };
    }
    row.querySelector('[data-act="set-deep"]').onclick = (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      if ($("dreaming-deep-model")) {
        $("dreaming-deep-model").value = entry.isDeep ? "__follow__" : entry.value;
        syncDreamingSelectionUI();
      }
      saveDreamingConfig({ quiet: true });
    };
    list.appendChild(row);
  };

  activeEntries.forEach((entry) => appendRow(entry, true));
  if (otherEntries.length) {
    const div = document.createElement("div");
    div.className = "ems-node-divider";
    div.innerHTML = `<span>${esc(t("其他可用模型", "Other available models"))}</span>`;
    list.appendChild(div);
    otherEntries.forEach((entry) => appendRow(entry, false));
  }
}

const DREAM_WD_LABELS_ZH = ["一", "二", "三", "四", "五", "六", "日"];
const DREAM_WD_LABELS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
let dreamSchedState = {
  schedule_mode: "instant",
  instant_mode: "range",
  schedule_weekdays: [0, 1, 2, 3, 4, 5, 6],
  schedule_include_dates: [],
  schedule_exclude_dates: [],
  deep_schedule_enabled: false,
  deep_schedule_weekdays: [6],
  deep_schedule_include_dates: [],
  deep_schedule_exclude_dates: [],
  incCal: { year: new Date().getFullYear(), month: new Date().getMonth(), dir: "" },
  deepCal: { year: new Date().getFullYear(), month: new Date().getMonth(), dir: "" },
};

function dreamFmtDate(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function dreamFmtWaitMin(min) {
  const m = Math.max(0, Number(min) || 0);
  if (m >= 60) { const h = m / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)}h`; }
  return `${Math.round(m)}min`;
}
function dreamComputeWaitPreview(idleMin, maxWaitHours, changeFactor, decayStart, decayFactor, opts = {}) {
  const minM = Math.max(0, Number(idleMin) || 0);
  const maxM = Math.max(minM, (Number(maxWaitHours) || 0) * 60);
  if (opts.hasLesson) return minM;
  let wait = maxM;
  if (opts.hasChange) {
    const cf = Number(changeFactor);
    if (Number.isFinite(cf) && cf > 0 && cf <= 1) wait *= cf;
  }
  const ds = Math.max(1, Math.round(Number(decayStart) || 1));
  const extra = Math.max(0, (opts.count || 1) - ds);
  if (extra > 0) {
    const df = Number(decayFactor);
    if (Number.isFinite(df) && df > 0 && df <= 1) wait *= Math.pow(df, extra);
  }
  return Math.max(minM, Math.min(maxM, wait));
}
function dreamNormWeekdays(raw, fallback) {
  const src = Array.isArray(raw) ? raw : fallback;
  return [...new Set((src || []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
}
function dreamNormDates(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((s) => String(s || "").trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)))].sort();
}
function dreamToggleDateArr(dateStr, monWd, weekdays, includeDates, excludeDates) {
  const inc = new Set(includeDates || []);
  const exc = new Set(excludeDates || []);
  const isWeekly = (weekdays || []).includes(monWd);
  const isActive = inc.has(dateStr) || (isWeekly && !exc.has(dateStr));
  if (isActive) { inc.delete(dateStr); if (isWeekly) exc.add(dateStr); }
  else { exc.delete(dateStr); if (!isWeekly) inc.add(dateStr); }
  return { includeDates: [...inc].sort(), excludeDates: [...exc].sort() };
}
function renderDreamRangePreview() {
  const box = $("dreaming-range-preview");
  if (!box) return;
  if (dreamSchedState.instant_mode === "fixed") { box.hidden = true; return; }
  box.hidden = false;
  const idle = Number($("dreaming-idle")?.value ?? 60);
  const wait = Number($("dreaming-max-wait")?.value ?? 24);
  const cf = Number($("dreaming-change-factor")?.value ?? 0.7);
  const ds = Number($("dreaming-decay-start")?.value ?? 5);
  const df = Number($("dreaming-decay-factor")?.value ?? 0.9);
  const wLesson = dreamComputeWaitPreview(idle, wait, cf, ds, df, { hasLesson: true });
  const wChange = dreamComputeWaitPreview(idle, wait, cf, ds, df, { hasChange: true, count: 1 });
  const w10 = dreamComputeWaitPreview(idle, wait, cf, ds, df, { count: 10 });
  box.innerHTML = `<span class="sub">${esc(t("当前规则预览：", "Live preview: "))}</span>`
    + `<code>${esc(t("例：教训", "Lesson"))} ${esc(dreamFmtWaitMin(wLesson))}</code>`
    + `<code>${esc(t("变更/决定", "Change/Decision"))} ${esc(dreamFmtWaitMin(wChange))}</code>`
    + `<code>10 ${esc(t("条", "items"))} ${esc(dreamFmtWaitMin(w10))}</code>`;
}
function renderDreamWeekdayStrip(containerId, selected, onToggle) {
  const el = $(containerId);
  if (!el) return;
  const labels = (typeof uiLang === "string" && uiLang === "en") ? DREAM_WD_LABELS_EN : DREAM_WD_LABELS_ZH;
  el.innerHTML = "";
  for (let d = 0; d < 7; d++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ems-weekday-pill";
    const on = selected.includes(d);
    btn.setAttribute("aria-pressed", String(on));
    if (on) btn.dataset.on = "1";
    btn.textContent = labels[d];
    btn.onclick = () => onToggle(d);
    el.appendChild(btn);
  }
}
function renderDreamCalendarWidget(containerId, prefix) {
  const el = $(containerId);
  if (!el) return;
  const isDeep = prefix === "deep";
  const cal = isDeep ? dreamSchedState.deepCal : dreamSchedState.incCal;
  const wdKey = isDeep ? "deep_schedule_weekdays" : "schedule_weekdays";
  const incKey = isDeep ? "deep_schedule_include_dates" : "schedule_include_dates";
  const excKey = isDeep ? "deep_schedule_exclude_dates" : "schedule_exclude_dates";
  const weekdays = dreamSchedState[wdKey];
  const includeDates = dreamSchedState[incKey];
  const excludeDates = dreamSchedState[excKey];
  const labels = (typeof uiLang === "string" && uiLang === "en") ? DREAM_WD_LABELS_EN : DREAM_WD_LABELS_ZH;
  const now = new Date();
  const todayStr = dreamFmtDate(now.getFullYear(), now.getMonth(), now.getDate());
  const first = new Date(cal.year, cal.month, 1);
  const startOffset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(cal.year, cal.month + 1, 0).getDate();
  const prevMonthDays = new Date(cal.year, cal.month, 0).getDate();
  const monthLabel = (typeof uiLang === "string" && uiLang === "en")
    ? first.toLocaleString("en-US", { year: "numeric", month: "short" })
    : `${cal.year} 年 ${cal.month + 1} 月`;
  const overrideCount = includeDates.length + excludeDates.length;

  el.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "ems-cal";
  const head = document.createElement("div");
  head.className = "ems-cal-head";
  const prevBtn = document.createElement("button");
  prevBtn.type = "button"; prevBtn.className = "ems-cal-nav"; prevBtn.textContent = "‹";
  prevBtn.onclick = () => {
    const d = new Date(cal.year, cal.month - 1, 1);
    cal.year = d.getFullYear(); cal.month = d.getMonth(); cal.dir = "right";
    renderDreamCalendarWidget(containerId, prefix);
  };
  const title = document.createElement("strong");
  title.className = "ems-cal-title"; title.textContent = monthLabel;
  const right = document.createElement("div"); right.className = "ems-cal-head-right";
  const todayBtn = document.createElement("button");
  todayBtn.type = "button"; todayBtn.className = "ems-cal-today"; todayBtn.textContent = t("今天", "Today");
  todayBtn.onclick = () => {
    cal.dir = (now.getFullYear() * 12 + now.getMonth()) > (cal.year * 12 + cal.month) ? "left" : "right";
    cal.year = now.getFullYear(); cal.month = now.getMonth();
    renderDreamCalendarWidget(containerId, prefix);
  };
  const nextBtn = document.createElement("button");
  nextBtn.type = "button"; nextBtn.className = "ems-cal-nav"; nextBtn.textContent = "›";
  nextBtn.onclick = () => {
    const d = new Date(cal.year, cal.month + 1, 1);
    cal.year = d.getFullYear(); cal.month = d.getMonth(); cal.dir = "left";
    renderDreamCalendarWidget(containerId, prefix);
  };
  right.appendChild(todayBtn); right.appendChild(nextBtn);
  head.appendChild(prevBtn); head.appendChild(title); head.appendChild(right);
  wrap.appendChild(head);

  const dow = document.createElement("div"); dow.className = "ems-cal-dow";
  for (let i = 0; i < 7; i++) { const sp = document.createElement("span"); sp.textContent = labels[i]; dow.appendChild(sp); }
  wrap.appendChild(dow);

  const grid = document.createElement("div");
  grid.className = "ems-cal-grid" + (cal.dir ? ` is-slide-${cal.dir}` : "");
  cal.dir = "";
  for (let i = 0; i < 42; i++) {
    let y = cal.year, m = cal.month, dayNum = 0, other = false;
    if (i < startOffset) {
      dayNum = prevMonthDays - startOffset + i + 1; m -= 1; if (m < 0) { m = 11; y -= 1; } other = true;
    } else if (i >= startOffset + daysInMonth) {
      dayNum = i - (startOffset + daysInMonth) + 1; m += 1; if (m > 11) { m = 0; y += 1; } other = true;
    } else { dayNum = i - startOffset + 1; }
    const monWd = i % 7;
    const ds = dreamFmtDate(y, m, dayNum);
    const isWeekly = weekdays.includes(monWd);
    const isInc = includeDates.includes(ds);
    const isExc = excludeDates.includes(ds);
    const isActive = isInc || (isWeekly && !isExc);
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "ems-cal-day"; btn.textContent = String(dayNum);
    btn.dataset.date = ds;
    if (other) btn.dataset.other = "1";
    if (ds === todayStr) btn.dataset.today = "1";
    if (isActive) btn.dataset.active = "1";
    if (isInc) btn.dataset.override = "on";
    else if (isExc) btn.dataset.override = "off";
    btn.onclick = () => {
      const next = dreamToggleDateArr(ds, monWd, dreamSchedState[wdKey], dreamSchedState[incKey], dreamSchedState[excKey]);
      dreamSchedState[incKey] = next.includeDates;
      dreamSchedState[excKey] = next.excludeDates;
      renderDreamCalendarWidget(containerId, prefix);
    };
    grid.appendChild(btn);
  }
  wrap.appendChild(grid);

  const foot = document.createElement("div"); foot.className = "ems-cal-foot";
  foot.innerHTML = `<div class="ems-cal-legend">`
    + `<span class="ems-cal-leg-item"><i class="ems-cal-swatch is-weekly"></i>${esc(t("每周规则", "Weekly"))}</span>`
    + `<span class="ems-cal-leg-item"><i class="ems-cal-swatch is-on"></i>${esc(t("单日开启", "On"))}</span>`
    + `<span class="ems-cal-leg-item"><i class="ems-cal-swatch is-off"></i>${esc(t("单日关闭", "Off"))}</span>`
    + `</div>`;
  if (overrideCount > 0) {
    const clearBtn = document.createElement("button");
    clearBtn.type = "button"; clearBtn.className = "ems-cal-clear";
    clearBtn.textContent = `${t("清除单日覆盖", "Clear")} (${overrideCount})`;
    clearBtn.onclick = () => {
      dreamSchedState[incKey] = [];
      dreamSchedState[excKey] = [];
      renderDreamCalendarWidget(containerId, prefix);
    };
    foot.appendChild(clearBtn);
  }
  wrap.appendChild(foot);
  el.appendChild(wrap);
}
function syncDreamScheduleUI() {
  const mode = dreamSchedState.schedule_mode === "scheduled" ? "scheduled" : "instant";
  const imode = dreamSchedState.instant_mode === "fixed" ? "fixed" : "range";
  const setPressed = (id, on) => { const el = $(id); if (el) el.setAttribute("aria-pressed", String(on)); };
  setPressed("dreaming-sched-mode-instant", mode === "instant");
  setPressed("dreaming-sched-mode-scheduled", mode === "scheduled");
  setPressed("dreaming-instant-range", imode === "range");
  setPressed("dreaming-instant-fixed", imode === "fixed");
  const hint = $("dreaming-inc-sched-hint");
  if (hint) hint.textContent = mode === "instant" ? t("有教训时自动拉到最短间隔", "Lessons pull interval down to minimum") : t("点击日期可单独开启或关闭当天的自动增量整理", "Click a date to override incremental dreaming");
  const instPane = $("dreaming-sched-instant-pane");
  const calPane = $("dreaming-sched-calendar-pane");
  if (instPane) instPane.hidden = mode !== "instant";
  if (calPane) calPane.hidden = mode !== "scheduled";
  const idleLabel = $("dreaming-idle-label");
  if (idleLabel) idleLabel.textContent = imode === "fixed" ? t("固定间隔（分钟）", "Fixed interval (min)") : t("最短间隔（分钟）", "Min interval (min)");
  for (const id of ["dreaming-max-wait-field", "dreaming-change-factor-field", "dreaming-decay-start-field", "dreaming-decay-factor-field"]) {
    const el = $(id); if (el) el.hidden = imode === "fixed";
  }
  renderDreamRangePreview();
  const deepOn = Boolean($("dreaming-deep-sched-enabled")?.checked);
  const deepCol = $("dreaming-deep-sched-collapse");
  if (deepCol) { if (deepOn) deepCol.dataset.open = "1"; else delete deepCol.dataset.open; }
  renderDreamWeekdayStrip("dreaming-sched-weekdays", dreamSchedState.schedule_weekdays, (day) => {
    const s = new Set(dreamSchedState.schedule_weekdays);
    if (s.has(day)) s.delete(day); else s.add(day);
    dreamSchedState.schedule_weekdays = [...s].sort((a, b) => a - b);
    syncDreamScheduleUI();
  });
  renderDreamWeekdayStrip("dreaming-deep-sched-weekdays", dreamSchedState.deep_schedule_weekdays, (day) => {
    const s = new Set(dreamSchedState.deep_schedule_weekdays);
    if (s.has(day)) s.delete(day); else s.add(day);
    dreamSchedState.deep_schedule_weekdays = [...s].sort((a, b) => a - b);
    syncDreamScheduleUI();
  });
  renderDreamCalendarWidget("dreaming-sched-cal", "inc");
  renderDreamCalendarWidget("dreaming-deep-sched-cal", "deep");
}

function renderDreamingConfig(cfg) {
  if (!$("engine-dreaming-card")) return;
  const d = cfg?.effective?.dreaming;
  if (!d) {
    if ($("engine-dreaming-badge")) $("engine-dreaming-badge").textContent = "—";
    if ($("engine-dreaming-summary")) $("engine-dreaming-summary").textContent = t("配置不可用", "Configuration unavailable");
    return;
  }
  const providers = Array.isArray(d.providers) ? d.providers : [];
  const llm = d.llm || {};
  const active = dreamActiveSelection();
  const configured = Boolean(
    (active.provider ? String(active.provider.base_url || "").trim() : String(llm.base_url || "").trim())
    && active.model
  );
  if ($("engine-dreaming-card")) $("engine-dreaming-card").classList.toggle("module-unconfigured", !configured);
  if ($("models-tab-dreaming")) $("models-tab-dreaming").classList.toggle("module-unconfigured", !configured);
  const badge = $("engine-dreaming-badge");
  if (badge) {
    badge.textContent = d.enabled ? (configured ? t("已启用", "Enabled") : t("缺模型配置", "LLM missing"))
      : t("未启用", "Disabled");
    badge.className = "pill " + (d.enabled && configured ? "ok" : d.enabled ? "warn" : "");
  }
  if ($("engine-dreaming-summary")) {
    $("engine-dreaming-summary").textContent =
      `Incremental: ${t("阈值", "threshold")} ${d.events_threshold} · ${t("空闲", "idle")} ${d.idle_minutes}min · ${t("最长等待", "max wait")} ${d.max_wait_hours}h`
      + ` · LLM: ${configured ? active.label : t("未配置独立模型", "not configured")}`
      + ` · Deep: ${dreamDeepLabel(d, providers)} · ${llm.max_model_calls} ${t("次模型调用", "model calls")} / ${llm.max_tool_calls} ${t("次工具调用", "tool calls")}`;
  }
  const set = (id, value) => { const el = $(id); if (el) el.value = value ?? ""; };
  const checked = (id, value) => { const el = $(id); if (el) el.checked = Boolean(value); };
  checked("dreaming-enabled", d.enabled);
  set("dreaming-threshold", d.events_threshold);
  set("dreaming-idle", d.idle_minutes);
  set("dreaming-max-wait", d.max_wait_hours);
  set("dreaming-change-factor", d.change_factor ?? 0.7);
  set("dreaming-decay-start", d.count_decay_start ?? 5);
  set("dreaming-decay-factor", d.count_decay_factor ?? 0.9);
  set("dreaming-sched-at", d.schedule_at || "03:30");
  set("dreaming-deep-sched-at", d.deep_schedule_at || "04:00");
  checked("dreaming-deep-sched-enabled", d.deep_schedule_enabled);
  dreamSchedState.schedule_mode = d.schedule_mode === "scheduled" ? "scheduled" : "instant";
  dreamSchedState.instant_mode = d.instant_mode === "fixed" ? "fixed" : "range";
  dreamSchedState.schedule_weekdays = dreamNormWeekdays(d.schedule_weekdays, [0, 1, 2, 3, 4, 5, 6]);
  dreamSchedState.schedule_include_dates = dreamNormDates(d.schedule_include_dates);
  dreamSchedState.schedule_exclude_dates = dreamNormDates(d.schedule_exclude_dates);
  dreamSchedState.deep_schedule_enabled = Boolean(d.deep_schedule_enabled);
  dreamSchedState.deep_schedule_weekdays = dreamNormWeekdays(d.deep_schedule_weekdays, [6]);
  dreamSchedState.deep_schedule_include_dates = dreamNormDates(d.deep_schedule_include_dates);
  dreamSchedState.deep_schedule_exclude_dates = dreamNormDates(d.deep_schedule_exclude_dates);
  syncDreamScheduleUI();
  const protocol = DREAM_PROTOCOL_OPTIONS.some(([value]) => value === llm.protocol) ? llm.protocol : "openai-chat";
  set("dreaming-protocol", protocol);
  set("dreaming-base-url", llm.base_url);
  set("dreaming-model", llm.model);
  set("dreaming-api-key-env", llm.api_key_env);
  set("dreaming-max-model-calls", llm.max_model_calls);
  set("dreaming-max-tool-calls", llm.max_tool_calls);
  set("dreaming-custom-prompt", d.custom_prompt || "");
  renderDreamingProviderSummary();
  renderDreamingModelSelect(d, providers);
  renderDreamingDeepSelect(d, providers);
  renderDreamingModelList(d, providers);
  dreamRenderEffort("dreaming-effort", "dreaming-effort-custom-field", "dreaming-effort-custom",
    dreamCurrentEffort(llm), t("默认", "Default"));
  dreamRenderEffort("dreaming-deep-effort", "dreaming-deep-effort-custom-field", "dreaming-deep-effort-custom",
    dreamDeepEffort(d), t("沿用设置", "Use settings"));
}

const DREAM_PROVIDER_FIELDS = [
  "id", "name", "protocol", "base_url", "path", "api_key_env", "models",
  "timeout", "temperature", "reasoning_effort", "context_tokens", "max_output_tokens",
  "extra_body",
];

function dreamNewProviderDraft() {
  return {
    id: null,
    name: "",
    protocol: "openai-chat",
    base_url: "",
    path: "",
    api_key_env: "",
    api_key: "",
    models: [],
    available: [],
    has_api_key: false,
    timeout: 120,
    temperature: 0.2,
    reasoning_effort: "",
    context_tokens: 262144,
    max_output_tokens: 32768,
    extra_body: {},
    clear_api_key: false,
  };
}

function dreamProviderPayload(p) {
  const out = {};
  for (const key of DREAM_PROVIDER_FIELDS) {
    if (p && p[key] !== undefined && p[key] !== null) {
      if (key === "extra_body") {
        if (typeof p[key] === "object" && !Array.isArray(p[key])) out[key] = { ...p[key] };
      } else {
        out[key] = Array.isArray(p[key]) ? p[key].map((m) => String(m)) : p[key];
      }
    }
  }
  if (p && p.api_key) out.api_key = String(p.api_key);
  else if (p && p.clear_api_key) out.clear_api_key = true;
  return out;
}

function dreamProviderSlug(name, providers, currentId) {
  let base = String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!base) base = "provider";
  const taken = new Set((providers || []).map((p) => String(p.id || "")));
  if (currentId) taken.delete(currentId);
  let id = base;
  let n = 2;
  while (taken.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

function dreamSetProviderError(message) {
  const el = $("dream-providers-error");
  if (!el) return;
  el.textContent = message || "";
  el.hidden = !message;
}

function dreamProviderTestMsg(text, kind = "") {
  const el = $("provider-test-msg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "sub" + (kind ? ` ${kind}` : "");
}

function renderDreamProviderList() {
  const box = $("provider-list");
  if (!box) return;
  const providers = dreamEndpoints();
  if (!providers.length) {
    box.innerHTML = `<div class="sub">${esc(t("尚未添加端点", "No endpoints yet"))}</div>`;
    return;
  }
  const activeId = dreamProviderDraft?.id || "";
  box.innerHTML = providers.map((p) => {
    const key = p.has_api_key ? ` · ${t("已存密钥", "key saved")}` : "";
    return `<div class="provider-item${String(p.id) === String(activeId) ? " on" : ""}" data-edit-provider="${esc(p.id)}" role="button" tabindex="0">`
      + `<div class="provider-item-main"><strong>${esc(dreamProviderName(p))}</strong>`
      + `<div class="sub">${esc(`${p.protocol || "openai-chat"} · ${dreamProviderModels(p).length} ${t("个模型", "models")}${key}`)}</div></div>`
      + `<button type="button" class="btn ghost provider-edit-btn" data-edit-provider="${esc(p.id)}">${esc(t("编辑", "Edit"))}</button>`
      + `</div>`;
  }).join("");
  box.querySelectorAll("[data-edit-provider]").forEach((el) => {
    el.onclick = () => editDreamProvider(el.getAttribute("data-edit-provider"));
  });
}

function renderDreamProviderModels() {
  const box = $("provider-models-list");
  if (!box) return;
  const draft = dreamProviderDraft || dreamNewProviderDraft();
  const all = [];
  for (const m of [...(draft.available || []), ...(draft.models || [])]) {
    const name = String(m || "").trim();
    if (name && !all.includes(name)) all.push(name);
  }
  if (!all.length) {
    box.innerHTML = `<div class="sub">${esc(t("尚未选择模型，可拉取或手动添加", "No models selected; pull or add models manually"))}</div>`;
    return;
  }
  const selected = new Set(draft.models || []);
  box.innerHTML = all.map((model) =>
    `<label class="ems-check provider-model-item"><input type="checkbox" class="ems-check-input" data-provider-model value="${esc(model)}"${selected.has(model) ? " checked" : ""}><span>${esc(model)}</span></label>`
  ).join("");
  box.querySelectorAll("input[data-provider-model]").forEach((cb) => {
    cb.onchange = () => {
      const current = dreamProviderDraft || dreamNewProviderDraft();
      const set = new Set(current.models || []);
      if (cb.checked) set.add(cb.value);
      else set.delete(cb.value);
      current.models = [...set];
    };
  });
}

function renderDreamProviderModalFields() {
  const draft = dreamProviderDraft || (dreamProviderDraft = dreamNewProviderDraft());
  const set = (id, value) => { const el = $(id); if (el) el.value = value ?? ""; };
  const title = $("provider-editor-title");
  if (title) title.textContent = draft.id ? t("编辑端点", "Edit endpoint") : t("新增端点", "Add endpoint");
  set("provider-name", draft.name || "");
  set("provider-protocol", draft.protocol || "openai-chat");
  set("provider-base-url", draft.base_url || "");
  set("provider-api-key", "");
  set("provider-api-key-env", draft.api_key_env || "");
  set("provider-context-tokens", draft.context_tokens ?? 262144);
  set("provider-max-output-tokens", draft.max_output_tokens ?? 32768);
  set("provider-path", draft.path || "");
  set("provider-timeout", Number.isFinite(Number(draft.timeout)) ? Number(draft.timeout) : 120);
  set("provider-temperature", Number.isFinite(Number(draft.temperature)) ? Number(draft.temperature) : 0.2);
  const advancedJson = $("provider-advanced-json");
  if (advancedJson) {
    const text = JSON.stringify(draft.extra_body && typeof draft.extra_body === "object" && !Array.isArray(draft.extra_body)
      ? draft.extra_body : {}, null, 2);
    advancedJson.value = text;
    advancedJson.dataset.draftJson = text;
  }
  const effortSel = $("provider-reasoning-effort");
  if (effortSel) {
    const effort = String(draft.reasoning_effort || "").trim();
    effortSel.innerHTML = `<option value="">${esc(t("默认", "Default"))}</option>`
      + DREAM_EFFORT_PRESETS.map(([value, zh, en]) => `<option value="${esc(value)}">${esc(t(zh, en))}</option>`).join("");
    effortSel.value = DREAM_EFFORT_PRESETS.some(([value]) => value === effort) ? effort : "";
    if (effortSel.selectedIndex < 0) effortSel.value = "";
  }
  set("provider-model-input", "");
  dreamRenderProviderKeyState();
  const delBtn = $("provider-delete-btn");
  if (delBtn) delBtn.hidden = !draft.id;
  dreamSetProviderError("");
  dreamProviderTestMsg("");
  renderDreamProviderList();
  renderDreamProviderModels();
}

function dreamRenderProviderKeyState() {
  const draft = dreamProviderDraft || dreamNewProviderDraft();
  const keyState = $("provider-key-state");
  if (keyState) {
    if (draft.clear_api_key) {
      keyState.textContent = t("保存后将清除已保存密钥", "The saved key will be removed on save");
    } else {
      keyState.textContent = draft.id
        ? (draft.has_api_key
          ? t("已保存密钥；留空则保持不变", "A key is saved; leave blank to keep it")
          : t("尚未保存密钥", "No key saved"))
        : t("密钥只写不读，保存后不会回显", "Key is write-only and never shown again");
    }
  }
  const clearBtn = $("provider-clear-key-btn");
  if (clearBtn) {
    const canClear = Boolean(draft.id && draft.has_api_key);
    clearBtn.hidden = !canClear;
    clearBtn.textContent = draft.clear_api_key
      ? t("取消清除密钥", "Keep saved key")
      : t("清除已保存密钥", "Remove saved key");
    clearBtn.setAttribute("aria-pressed", draft.clear_api_key ? "true" : "false");
  }
}

function renderDreamProviderModal() {
  if (!$("dream-providers-modal")) return;
  if (!dreamProviderDraft) dreamProviderDraft = dreamNewProviderDraft();
  renderDreamProviderModalFields();
}

function editDreamProvider(id) {
  const p = dreamProviderById(id);
  if (!p) return;
  const fresh = dreamNewProviderDraft();
  dreamProviderDraft = {
    ...fresh,
    id: p.id,
    name: p.name || p.id,
    protocol: p.protocol || "openai-chat",
    base_url: p.base_url || "",
    path: p.path || "",
    api_key_env: p.api_key_env || "",
    api_key: "",
    models: dreamProviderModels(p),
    available: [],
    has_api_key: Boolean(p.has_api_key),
    timeout: p.timeout ?? fresh.timeout,
    temperature: p.temperature ?? fresh.temperature,
    reasoning_effort: p.reasoning_effort || "",
    context_tokens: p.context_tokens ?? fresh.context_tokens,
    max_output_tokens: p.max_output_tokens ?? fresh.max_output_tokens,
    extra_body: p.extra_body && typeof p.extra_body === "object" && !Array.isArray(p.extra_body) ? { ...p.extra_body } : {},
    clear_api_key: false,
  };
  const adv = $("provider-advanced");
  if (adv) adv.open = false;
  renderDreamProviderModal();
}

function dreamParseProviderAdvanced(draft) {
  const defaults = {
    path: String(draft.path || ""),
    timeout: Number.isFinite(Number(draft.timeout)) ? Number(draft.timeout) : 120,
    temperature: Number.isFinite(Number(draft.temperature)) ? Number(draft.temperature) : 0.2,
    extra_body: draft.extra_body && typeof draft.extra_body === "object" && !Array.isArray(draft.extra_body)
      ? { ...draft.extra_body } : {},
  };
  const advancedJson = $("provider-advanced-json");
  const raw = advancedJson ? String(advancedJson.value || "").trim() : "";
  if (!raw) return { ...defaults, extra_body: {} };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(t("额外请求参数不是合法 JSON：", "Extra request parameters are not valid JSON: ") + String(e?.message || e));
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(t("额外请求参数必须是 JSON 对象", "Extra request parameters must be a JSON object"));
  }
  return { ...defaults, extra_body: parsed };
}

function dreamSyncProviderDraftFromForm() {
  const draft = dreamProviderDraft || (dreamProviderDraft = dreamNewProviderDraft());
  draft.name = ($("provider-name")?.value || "").trim();
  draft.protocol = $("provider-protocol")?.value || "openai-chat";
  draft.base_url = ($("provider-base-url")?.value || "").trim();
  draft.api_key = ($("provider-api-key")?.value || "").trim();
  if (draft.api_key) draft.clear_api_key = false;
  draft.api_key_env = ($("provider-api-key-env")?.value || "").trim();
  const numberField = (id, fallback) => {
    const raw = $(id)?.value;
    if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
    const value = Number(raw);
    return Number.isFinite(value) ? value : NaN;
  };
  draft.reasoning_effort = $("provider-reasoning-effort")?.value || "";
  draft.context_tokens = numberField("provider-context-tokens", draft.context_tokens ?? 262144);
  draft.max_output_tokens = numberField("provider-max-output-tokens", draft.max_output_tokens ?? 32768);
  const pathEl = $("provider-path");
  if (pathEl) draft.path = String(pathEl.value || "").trim();
  draft.timeout = numberField("provider-timeout", draft.timeout ?? 120);
  draft.temperature = numberField("provider-temperature", draft.temperature ?? 0.2);
  if (!Number.isFinite(draft.timeout) || draft.timeout <= 0) {
    throw new Error(t("超时需为大于 0 的数字", "Timeout must be a number greater than 0"));
  }
  if (!Number.isFinite(draft.temperature) || draft.temperature < 0 || draft.temperature > 2) {
    throw new Error(t("温度需在 0 到 2 之间", "Temperature must be between 0 and 2"));
  }
  const advancedJson = $("provider-advanced-json");
  if (advancedJson) {
    const parsed = dreamParseProviderAdvanced(draft);
    draft.extra_body = parsed.extra_body;
  }
  return draft;
}

function dreamProviderConnectionBody(extra = {}) {
  const draft = dreamSyncProviderDraftFromForm();
  const body = {
    protocol: draft.protocol || "openai-chat",
    base_url: draft.base_url || "",
    api_key_env: draft.api_key_env || "",
    path: draft.path || "",
    timeout: Number.isFinite(draft.timeout) ? draft.timeout : 120,
    temperature: Number.isFinite(draft.temperature) ? draft.temperature : 0.2,
    extra_body: draft.extra_body && typeof draft.extra_body === "object" && !Array.isArray(draft.extra_body)
      ? draft.extra_body : {},
    ...extra,
  };
  if (draft.id && dreamProviderById(draft.id)) body.provider_id = draft.id;
  if (draft.api_key) body.api_key = draft.api_key;
  else if (draft.clear_api_key) body.clear_api_key = true;
  return body;
}

function addDreamProviderModel() {
  const input = $("provider-model-input");
  const value = (input?.value || "").trim();
  if (!value) return;
  const draft = dreamSyncProviderDraftFromForm();
  if (!draft.models.includes(value)) draft.models.push(value);
  if (!draft.available.includes(value)) draft.available.push(value);
  if (input) input.value = "";
  renderDreamProviderModels();
}

async function pullDreamProviderModels() {
  const btn = $("provider-models-pull");
  dreamSetProviderError("");
  dreamProviderTestMsg(t("正在获取模型列表…", "Fetching model list…"));
  if (btn) btn.disabled = true;
  try {
    const draft = dreamSyncProviderDraftFromForm();
    const res = await api("/api/dream/models", dreamProviderConnectionBody());
    const models = Array.isArray(res?.models) ? res.models.map((m) => String(m || "").trim()).filter(Boolean) : [];
    draft.available = [...new Set([...models, ...(draft.available || [])])];
    renderDreamProviderModels();
    dreamProviderTestMsg(t(`已获取 ${models.length} 个模型，请勾选`, `Fetched ${models.length} model(s); select below`), "ok");
    toast(t(`已获取 ${models.length} 个模型`, `Fetched ${models.length} model(s)`), "ok");
  } catch (e) {
    const message = String(e?.message || e);
    dreamSetProviderError(message);
    dreamProviderTestMsg(t("获取失败：", "Fetch failed: ") + message, "err");
    toast(message, "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function probeDreamProvider() {
  const btn = $("provider-test-btn");
  dreamSetProviderError("");
  let draft;
  try {
    draft = dreamSyncProviderDraftFromForm();
  } catch (e) {
    const message = String(e?.message || e);
    dreamSetProviderError(message);
    dreamProviderTestMsg(t("连接失败：", "Connection failed: ") + message, "err");
    return;
  }
  const model = (draft.models && draft.models[0]) || (($("provider-model-input")?.value || "").trim());
  if (!model) {
    dreamSetProviderError(t("请先选择或填写一个模型", "Select or enter a model first"));
    dreamProviderTestMsg(t("请先选择或填写一个模型", "Select or enter a model first"), "err");
    return;
  }
  dreamProviderTestMsg(t("正在测试连接…", "Testing connection…"));
  if (btn) btn.disabled = true;
  try {
    const res = await api("/api/dream/probe", dreamProviderConnectionBody({ model }));
    const latency = res?.latency_ms != null ? ` · ${res.latency_ms} ms` : "";
    const reply = res?.reply ? ` · ${String(res.reply).slice(0, 60)}` : "";
    dreamProviderTestMsg(`${t("连接成功", "Connection OK")} · ${res?.model || model}${latency}${reply}`, "ok");
    toast(t("连接成功", "Connection OK"), "ok");
  } catch (e) {
    const message = String(e?.message || e);
    dreamProviderTestMsg(t("连接失败：", "Connection failed: ") + message, "err");
    toast(message, "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveDreamProvider() {
  const btn = $("provider-save-btn");
  dreamSetProviderError("");
  let draft;
  try {
    draft = dreamSyncProviderDraftFromForm();
  } catch (e) {
    dreamSetProviderError(String(e?.message || e));
    return;
  }
  if (!draft.name) {
    dreamSetProviderError(t("请填写端点名称", "Enter an endpoint name"));
    return;
  }
  if (!draft.base_url) {
    dreamSetProviderError(t("请填写 Base URL", "Enter the base URL"));
    return;
  }
  if ([draft.timeout, draft.temperature, draft.context_tokens, draft.max_output_tokens].some((v) => !Number.isFinite(v))) {
    dreamSetProviderError(t("请检查超时、温度和 token 预算", "Check timeout, temperature and token budgets"));
    return;
  }
  if (draft.timeout < 1 || draft.temperature < 0 || draft.temperature > 2) {
    dreamSetProviderError(t("超时需大于 0，温度需在 0 到 2 之间", "Timeout must be > 0 and temperature between 0 and 2"));
    return;
  }
  if (draft.context_tokens < 512 || draft.max_output_tokens < 64) {
    dreamSetProviderError(t("上下文至少 512 token，最大输出至少 64 token", "Context must be at least 512 tokens and max output at least 64"));
    return;
  }
  const providers = dreamEndpoints();
  const existing = draft.id ? providers.find((p) => String(p.id) === String(draft.id)) : null;
  const id = existing ? existing.id : dreamProviderSlug(draft.name, providers);
  const models = [...new Set((draft.models || []).map((m) => String(m || "").trim()).filter(Boolean))];
  const payload = {
    id,
    name: draft.name,
    protocol: draft.protocol || "openai-chat",
    base_url: draft.base_url,
    path: draft.path || "",
    api_key_env: draft.api_key_env || "",
    models,
  };
  payload.timeout = Number(draft.timeout);
  payload.temperature = Number(draft.temperature);
  payload.reasoning_effort = draft.reasoning_effort || "";
  payload.context_tokens = Math.round(Number(draft.context_tokens));
  payload.max_output_tokens = Math.round(Number(draft.max_output_tokens));
  payload.extra_body = draft.extra_body && typeof draft.extra_body === "object" && !Array.isArray(draft.extra_body)
    ? draft.extra_body : {};
  if (draft.api_key) payload.api_key = draft.api_key;
  else if (draft.clear_api_key) payload.clear_api_key = true;
  const next = [];
  for (const p of providers) {
    if (String(p.id) === String(id)) next.push(dreamProviderPayload(payload));
    else next.push(dreamProviderPayload(p));
  }
  if (!next.some((p) => String(p.id) === String(id))) next.push(dreamProviderPayload(payload));
  if (btn) { btn.disabled = true; liquidState(btn, "busy"); }
  try {
    const saved = await api("/api/config", { dreaming: { providers: next } });
    lastConfigData = saved;
    const savedProvider = dreamProviderById(id, dreamEndpoints());
    const fresh = dreamNewProviderDraft();
    dreamProviderDraft = {
      ...fresh,
      id,
      name: savedProvider?.name || payload.name,
      protocol: savedProvider?.protocol || payload.protocol,
      base_url: savedProvider?.base_url || payload.base_url,
      path: savedProvider?.path || payload.path || "",
      api_key_env: savedProvider?.api_key_env || payload.api_key_env || "",
      api_key: "",
      models: savedProvider ? dreamProviderModels(savedProvider) : models,
      available: draft.available || [],
      has_api_key: Boolean(savedProvider?.has_api_key || payload.api_key),
      timeout: savedProvider?.timeout ?? payload.timeout ?? fresh.timeout,
      temperature: savedProvider?.temperature ?? payload.temperature ?? fresh.temperature,
      reasoning_effort: savedProvider?.reasoning_effort || payload.reasoning_effort || "",
      context_tokens: savedProvider?.context_tokens ?? payload.context_tokens ?? fresh.context_tokens,
      max_output_tokens: savedProvider?.max_output_tokens ?? payload.max_output_tokens ?? fresh.max_output_tokens,
      extra_body: savedProvider?.extra_body || payload.extra_body || {},
      clear_api_key: false,
    };
    renderDreamingConfig(saved);
    renderDreamProviderModal();
    dreamProviderTestMsg(t("端点已保存", "Endpoint saved"), "ok");
    liquidState(btn, "done", t("已保存", "Saved"));
    toast(t(`已保存端点「${payload.name}」`, `Endpoint “${payload.name}” saved`), "ok");
  } catch (e) {
    liquidState(btn, "");
    dreamSetProviderError(String(e?.message || e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteDreamProvider() {
  dreamSetProviderError("");
  const draftId = String(dreamProviderDraft?.id || "").trim();
  if (!draftId) {
    dreamSetProviderError(t("请先选择要删除的端点", "Select an endpoint to delete"));
    return;
  }
  const providers = dreamEndpoints();
  const target = providers.find((p) => String(p.id) === draftId);
  if (!target) {
    dreamSetProviderError(t("端点不存在或已被删除", "Endpoint not found or already deleted"));
    return;
  }
  const next = providers.filter((p) => String(p.id) !== draftId).map((p) => dreamProviderPayload(p));
  try {
    const saved = await api("/api/config", { dreaming: { providers: next } });
    lastConfigData = saved;
    dreamProviderDraft = dreamNewProviderDraft();
    renderDreamingConfig(saved);
    renderDreamProviderModal();
    dreamProviderTestMsg(t(`已删除端点「${dreamProviderName(target)}」`, `Endpoint “${dreamProviderName(target)}” deleted`), "ok");
    toast(t("端点已删除", "Endpoint deleted"), "ok");
  } catch (e) {
    dreamSetProviderError(String(e?.message || e));
  }
}

function openDreamEndpointsModal() {
  dreamProviderDraft = dreamNewProviderDraft();
  const modal = $("dream-providers-modal");
  if (!modal) return;
  const adv = $("provider-advanced");
  if (adv) adv.open = false;
  renderDreamProviderModal();
  modal.hidden = false;
  modal.classList.add("on");
  modal.removeAttribute("aria-hidden");
  const dialog = $("dream-providers-dialog");
  if (dialog && typeof dialog.focus === "function") {
    try { dialog.focus(); } catch { /* ignore */ }
  }
}

function closeDreamEndpointsModal() {
  const modal = $("dream-providers-modal");
  if (modal) {
    modal.classList.remove("on");
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
  }
  dreamProviderDraft = null;
  dreamSetProviderError("");
}

let dreamSaving = false;
async function saveDreamingConfig({ quiet = false } = {}) {
  if (dreamSaving) return;
  const btn = $("dreaming-save-btn");
  const msg = $("dreaming-save-msg");
  const num = (id, fallback) => {
    const el = $(id);
    const value = el ? Number(el.value) : NaN;
    return Number.isFinite(value) ? value : fallback;
  };
  const llmPayload = dreamBuildLlmPayload();
  const deepPayload = dreamBuildDeepPayload(llmPayload);
  const providers = dreamEndpoints().map((p) => dreamProviderPayload(p));
  const payload = {
    dreaming: {
      enabled: Boolean($("dreaming-enabled").checked),
      events_threshold: Math.max(1, Math.round(num("dreaming-threshold", 30))),
      idle_minutes: Math.max(0, num("dreaming-idle", 60)),
      max_wait_hours: Math.max(0, num("dreaming-max-wait", 24)),
      schedule_mode: dreamSchedState.schedule_mode,
      instant_mode: dreamSchedState.instant_mode,
      change_factor: Math.min(1, Math.max(0.05, num("dreaming-change-factor", 0.7))),
      count_decay_start: Math.max(1, Math.round(num("dreaming-decay-start", 5))),
      count_decay_factor: Math.min(1, Math.max(0.05, num("dreaming-decay-factor", 0.9))),
      schedule_weekdays: dreamSchedState.schedule_weekdays,
      schedule_at: ($("dreaming-sched-at")?.value || "03:30"),
      schedule_include_dates: dreamSchedState.schedule_include_dates,
      schedule_exclude_dates: dreamSchedState.schedule_exclude_dates,
      deep_schedule_enabled: Boolean($("dreaming-deep-sched-enabled")?.checked),
      deep_schedule_weekdays: dreamSchedState.deep_schedule_weekdays,
      deep_schedule_at: ($("dreaming-deep-sched-at")?.value || "04:00"),
      deep_schedule_include_dates: dreamSchedState.deep_schedule_include_dates,
      deep_schedule_exclude_dates: dreamSchedState.deep_schedule_exclude_dates,
      custom_prompt: $("dreaming-custom-prompt").value.trim(),
      llm: llmPayload,
      deep_llm: deepPayload,
      providers,
    },
  };
  dreamSaving = true;
  if (!quiet) {
    if (btn) btn.disabled = true;
    liquidState(btn, "busy");
    if (msg) msg.textContent = t("保存中…", "Saving…");
  }
  try {
    const saved = await api("/api/config", payload);
    lastConfigData = saved;
    renderDreamingConfig(saved);
    if (!quiet) {
      if (msg) msg.textContent = t("已保存并生效", "Saved and applied");
      liquidState(btn, "done", t("已保存", "Saved"));
    }
    toast(t("Dreaming 配置已保存", "Dreaming settings saved"), "ok");
    if (!quiet) await refreshModels();
  } catch (e) {
    if (!quiet) {
      liquidState(btn, "");
      if (msg) msg.textContent = String(e.message || e);
    }
    toast(String(e.message || e), "err");
  } finally {
    dreamSaving = false;
    if (!quiet && btn) btn.disabled = false;
  }
}

if ($("engine-dreaming-card") && $("dreaming-save-btn")) {
  $("dreaming-save-btn").onclick = () => saveDreamingConfig();
}
if ($("dreaming-sched-mode-instant")) $("dreaming-sched-mode-instant").onclick = () => { dreamSchedState.schedule_mode = "instant"; syncDreamScheduleUI(); };
if ($("dreaming-sched-mode-scheduled")) $("dreaming-sched-mode-scheduled").onclick = () => { dreamSchedState.schedule_mode = "scheduled"; syncDreamScheduleUI(); };
if ($("dreaming-instant-range")) $("dreaming-instant-range").onclick = () => { dreamSchedState.instant_mode = "range"; syncDreamScheduleUI(); };
if ($("dreaming-instant-fixed")) $("dreaming-instant-fixed").onclick = () => { dreamSchedState.instant_mode = "fixed"; syncDreamScheduleUI(); };
if ($("dreaming-deep-sched-enabled")) $("dreaming-deep-sched-enabled").onchange = () => syncDreamScheduleUI();
for (const id of ["dreaming-idle", "dreaming-max-wait", "dreaming-change-factor", "dreaming-decay-start", "dreaming-decay-factor"]) {
  if ($(id)) $(id).addEventListener("input", renderDreamRangePreview);
}

if ($("dream-open-btn")) $("dream-open-btn").onclick = () => openDreamConfigModal({});
if ($("dream-incremental-btn")) $("dream-incremental-btn").onclick = () => runDreamIncremental();
if ($("dream-settings-btn")) {
  $("dream-settings-btn").onclick = () => {
    showTab("settings");
    applySettingsSubtab("models");
    applyModelsSubtab("dreaming");
    const card = $("engine-dreaming-card");
    if (card && typeof card.scrollIntoView === "function") {
      setTimeout(() => { try { card.scrollIntoView({ behavior: "smooth", block: "center" }); } catch { card.scrollIntoView(); } }, 60);
    }
  };
}
if ($("dream-error-retry")) $("dream-error-retry").onclick = () => refreshDreaming();
if ($("dream-claims-filter")) {
  $("dream-claims-filter").onchange = () => {
    dreamClaimFilter = $("dream-claims-filter").value || "open";
    refreshDreamClaims();
  };
}
if ($("dream-claims-project")) {
  $("dream-claims-project").onchange = () => {
    dreamProjectFilter = $("dream-claims-project").value || "";
    refreshDreamClaims();
  };
}
if ($("dream-claims-refresh")) $("dream-claims-refresh").onclick = () => refreshDreaming();
if ($("dream-cfg-cancel")) $("dream-cfg-cancel").onclick = closeDreamConfigModal;
if ($("dream-launch-close")) $("dream-launch-close").onclick = closeDreamConfigModal;
if ($("dream-cfg-estimate-btn")) $("dream-cfg-estimate-btn").onclick = estimateDreamRun;
if ($("dream-cfg-project")) $("dream-cfg-project").onchange = () => dreamCfgSyncScope();
if ($("dream-cfg-mode")) $("dream-cfg-mode").onchange = dreamCfgSyncScope;
if ($("dreaming-providers-btn")) $("dreaming-providers-btn").onclick = openDreamEndpointsModal;
if ($("dreaming-model-select")) $("dreaming-model-select").onchange = syncDreamingSelectionUI;
if ($("dreaming-effort")) {
  $("dreaming-effort").onchange = () => dreamToggleEffortCustom("dreaming-effort", "dreaming-effort-custom-field");
}
if ($("dreaming-deep-effort")) {
  $("dreaming-deep-effort").onchange = () => dreamToggleEffortCustom("dreaming-deep-effort", "dreaming-deep-effort-custom-field");
}
if ($("dream-cfg-effort")) {
  $("dream-cfg-effort").onchange = () => dreamToggleEffortCustom("dream-cfg-effort", "dream-cfg-effort-custom-field");
}
if ($("dream-providers-close")) $("dream-providers-close").onclick = closeDreamEndpointsModal;
if ($("dream-providers-modal")) {
  $("dream-providers-modal").addEventListener("click", (e) => {
    if (e.target === $("dream-providers-modal")) closeDreamEndpointsModal();
  });
  document.addEventListener("keydown", (e) => {
    const modal = $("dream-providers-modal");
    if (e.key === "Escape" && modal && !modal.hidden) {
      e.preventDefault();
      closeDreamEndpointsModal();
    }
  });
}
if ($("dream-provider-add")) {
  $("dream-provider-add").onclick = () => {
    dreamProviderDraft = dreamNewProviderDraft();
    const adv = $("provider-advanced");
    if (adv) adv.open = false;
    renderDreamProviderModal();
  };
}
if ($("provider-save-btn")) $("provider-save-btn").onclick = () => { saveDreamProvider(); };
if ($("provider-test-btn")) $("provider-test-btn").onclick = () => { probeDreamProvider(); };
if ($("provider-delete-btn")) $("provider-delete-btn").onclick = () => { deleteDreamProvider(); };
if ($("provider-models-pull")) $("provider-models-pull").onclick = () => { pullDreamProviderModels(); };
if ($("provider-model-add")) $("provider-model-add").onclick = addDreamProviderModel;
if ($("provider-protocol")) {
  $("provider-protocol").onchange = () => {
    // Switching protocol drops a previously stored path so the backend applies the
    // new protocol's canonical endpoint.
    if (!dreamProviderDraft) return;
    dreamProviderDraft.protocol = $("provider-protocol").value || "openai-chat";
    dreamProviderDraft.path = "";
    const pathEl = $("provider-path");
    if (pathEl) pathEl.value = "";
  };
}
if ($("provider-clear-key-btn")) {
  $("provider-clear-key-btn").onclick = () => {
    const draft = dreamProviderDraft || (dreamProviderDraft = dreamNewProviderDraft());
    if (!draft.id || !draft.has_api_key) return;
    draft.clear_api_key = !draft.clear_api_key;
    if (draft.clear_api_key) {
      draft.api_key = "";
      const keyInput = $("provider-api-key");
      if (keyInput) keyInput.value = "";
    }
    dreamRenderProviderKeyState();
  };
}
if ($("provider-model-input")) {
  $("provider-model-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addDreamProviderModel();
    }
  });
}
if ($("dream-cfg-start")) {
  $("dream-cfg-start").onclick = () => {
    dreamCfgShowErr("");
    let payload;
    try { payload = dreamCfgPayload(); } catch (e) { dreamCfgShowErr(String(e.message || e)); return; }
    closeDreamConfigModal();
    startDreamRun(payload);
  };
}
if ($("dream-launch-modal")) {
  $("dream-launch-modal").addEventListener("click", (e) => {
    if (e.target === $("dream-launch-modal")) closeDreamConfigModal();
  });
  document.addEventListener("keydown", (e) => {
    const modal = $("dream-launch-modal");
    if (e.key === "Escape" && modal && !modal.hidden) {
      e.preventDefault();
      closeDreamConfigModal();
    }
  });
}
if ($("dream-cancel-btn")) {
  $("dream-cancel-btn").onclick = async () => {
    if (!dreamActiveRunId) return;
    try {
      await api(`/api/dream/runs/${dreamActiveRunId}/cancel`, {});
      toast(t("已请求取消本轮", "Cancellation requested"), "ok");
    } catch (e) { toast(String(e.message || e), "err"); }
  };
}

/* ------------------------------------------------------------------ star chart */

const GRAPH_KINDS = ["决定", "尝试", "结果", "变更", "教训"];
const GRAPH_RELS = ["改变", "否定", "重复", "因为", "细化"];
const KIND_COLOR = {
  "决定": "#6aa9ff",
  "尝试": "#f0b46c",
  "结果": "#63d19a",
  "变更": "#c9a6ff",
  "教训": "#ef7b7b",
};
const REL_COLOR = {
  "改变": "#d9a05b",
  "否定": "#ef7b7b",
  "重复": "#63d19a",
  "因为": "#a08ad8",
  "细化": "#6aa9ff",
};

const graphState = {
  data: null,
  loading: false,
  error: "",
  nodes: [],
  byId: new Map(),
  edges: [],
  adjacency: new Map(),
  pairByKey: new Map(),
  filters: { project: "", rel: "", kinds: null, query: "" },
  semanticHits: null,
  list: false,
  searchSeq: 0,
  cam: { x: 0, y: 0, zoom: 1 },
  selectedNodeId: null,
  selectedEdgeKey: null,
  hoverNodeId: null,
  hoverEdgeKey: null,
  dragging: false,
  didDrag: false,
  dragStart: { x: 0, y: 0, camX: 0, camY: 0 },
};

function exploreProjectInGraph(projectName) {
  graphState.filters.project = projectName || "";
  graphState.selectedNodeId = null;
  graphState.selectedEdgeKey = null;
  showTab("graph", { lens: true });
}

function decodeGraphPos(row) {
  if (!row || !Number.isFinite(row.x) || !Number.isFinite(row.y) || !Number.isFinite(row.z)) return null;
  if (row.z === 2 ** -40) {
    const x = row.x * 32;
    const y = -row.y * 32;
    if (Math.abs(x) <= 8192 && Math.abs(y) <= 8192) return { x, y };
    return null;
  }
  return { x: (row.x + row.z * 0.29) * 32, y: (-row.y + row.z * 0.44) * 32 };
}

function buildGraphModel(raw) {
  const events = raw?.events || [];
  const positions = new Map((raw?.positions || []).map((p) => [p.id, decodeGraphPos(p)]));
  const byProject = new Map();
  for (const ev of events) {
    const key = ev.project || "__unfiled";
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key).push(ev);
  }
  const projectKeys = [...byProject.keys()].sort((a, b) => a.localeCompare(b));
  const golden = Math.PI * (3 - Math.sqrt(5));
  const nodes = [];
  const byId = new Map();

  projectKeys.forEach((pkey, gi) => {
    const list = byProject.get(pkey);
    const centerR = projectKeys.length > 1 ? 210 * Math.sqrt(gi + 0.5) : 0;
    const centerA = gi * golden;
    const cx = centerR * Math.cos(centerA);
    const cy = centerR * Math.sin(centerA);
    list.forEach((ev, i) => {
      const saved = positions.get(ev.id);
      const r = 26 + Math.sqrt(i + 1) * 30;
      const a = i * golden + gi * 0.7;
      const node = {
        ...ev,
        projectKey: ev.project || "__unfiled",
        wx: saved ? saved.x : cx + r * Math.cos(a),
        wy: saved ? saved.y : cy + r * Math.sin(a),
        degree: 0,
      };
      nodes.push(node);
      byId.set(node.id, node);
    });
  });

  const pairByKey = new Map((raw?.pairs || []).map((p) => [`${p.src}|${p.dst}`, p]));
  const edges = [];
  const adjacency = new Map();
  for (const e of raw?.edges || []) {
    if (!byId.has(e.src) || !byId.has(e.dst) || e.src === e.dst) continue;
    const key = `${e.src}|${e.dst}|${e.rel}`;
    const edge = { ...e, key, pair: pairByKey.get(`${e.src}|${e.dst}`) || null };
    edges.push(edge);
    byId.get(e.src).degree++;
    byId.get(e.dst).degree++;
    if (!adjacency.has(e.src)) adjacency.set(e.src, []);
    if (!adjacency.has(e.dst)) adjacency.set(e.dst, []);
    adjacency.get(e.src).push(edge);
    adjacency.get(e.dst).push(edge);
  }

  graphState.data = raw;
  graphState.nodes = nodes;
  graphState.byId = byId;
  graphState.edges = edges;
  graphState.adjacency = adjacency;
  graphState.pairByKey = pairByKey;
}

function visibleGraphSubset() {
  const f = graphState.filters;
  const hitSet = graphState.semanticHits;
  const visNodes = graphState.nodes.filter((n) => {
    if (f.project) {
      if (f.project === "__unfiled" && n.project) return false;
      if (f.project !== "__unfiled" && n.project !== f.project) return false;
    }
    if (f.kinds && !f.kinds.includes(n.kind)) return false;
    if (hitSet && !hitSet.has(n.id)) return false;
    return true;
  });
  const visIds = new Set(visNodes.map((n) => n.id));
  const visEdges = graphState.edges.filter((e) => {
    if (!visIds.has(e.src) || !visIds.has(e.dst)) return false;
    if (f.rel && e.rel !== f.rel) return false;
    return true;
  });
  return { visNodes, visIds, visEdges };
}

function canvasMetrics() {
  const canvas = $("graph-canvas");
  if (!canvas) return { width: 840, height: 520 };
  const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { width: 0, height: 0 };
  const width = rect.width > 0 ? rect.width : (canvas.width || 840);
  const height = rect.height > 0 ? rect.height : (canvas.height || 520);
  return { width, height, rect };
}

function worldToScreen(wx, wy, width, height) {
  const { x, y, zoom } = graphState.cam;
  return { sx: width / 2 + (wx - x) * zoom, sy: height / 2 + (wy - y) * zoom };
}

function updateGraphResults() {
  const list = $("graph-results"), toggle = $("graph-view-toggle");
  if (!list || !toggle) return;
  const hits = graphState.semanticHits;
  const open = Boolean(hits && graphState.list);
  toggle.hidden = !hits;
  toggle.textContent = open ? t("星图", "Star chart") : t("列表", "List");
  $("graph-canvas-wrap").classList.toggle("show-list", open);
  $("graph-canvas").inert = open;
  list.inert = !open;
  if (!open) return;
  const visible = new Set(visibleGraphSubset().visNodes.map(n => n.id));
  const rows = [];
  for (const [id, hit] of hits) {
    if (!visible.has(id)) continue;
    const n = graphState.byId.get(id);
    const score = Number.isFinite(hit.score) ? hit.score.toFixed(3) : hit.related ? t("关联", "Related") : "";
    rows.push(`<button type="button" class="graph-result" data-atom="${id}" aria-pressed="${id === graphState.selectedNodeId}">
      <span>#${id}<small>${esc(kindLabel(n.kind))}</small></span>
      <span>${n.user_cue ? `<strong>${esc(n.user_cue)}</strong>` : ""}<span>${esc(n.text)}</span>
      <small>${esc(n.project || t("未归类", "Unfiled"))} · ${esc(when(n.ts))}${hit.stale ? esc(t(" · 已失效", " · Superseded")) : ""}</small></span>
      <small>${esc(score)}</small></button>`);
  }
  list.innerHTML = rows.join("") || `<p class="sub">${esc(t("没有找到匹配的记忆", "No matching memories"))}</p>`;
}

function resetGraphView() {
  updateGraphResults();
  const { visNodes } = visibleGraphSubset();
  if (!visNodes.length) {
    graphState.cam = { x: 0, y: 0, zoom: 1 };
    drawGraph();
    return;
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of visNodes) {
    minX = Math.min(minX, n.wx);
    maxX = Math.max(maxX, n.wx);
    minY = Math.min(minY, n.wy);
    maxY = Math.max(maxY, n.wy);
  }
  const { width, height } = canvasMetrics();
  const spanX = Math.max(120, maxX - minX + 90);
  const spanY = Math.max(120, maxY - minY + 90);
  const zoom = Math.max(0.2, Math.min(2.2, Math.min(width / spanX, height / spanY) * 0.85));
  graphState.cam = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom };
  drawGraph();
}

function renderGraphControls() {
  const projSel = $("graph-filter-project");
  if (projSel) {
    const names = new Set((graphState.data?.projects || []).map((p) => p.name));
    for (const n of graphState.nodes) if (n.project) names.add(n.project);
    const hasUnfiled = graphState.nodes.some((n) => !n.project);
    const opts = [`<option value="">${esc(t("全部项目", "All projects"))}</option>`];
    for (const name of [...names].sort()) {
      opts.push(`<option value="${esc(name)}">${esc(name)}</option>`);
    }
    if (hasUnfiled) opts.push(`<option value="__unfiled">${esc(t("未归类", "Uncategorized"))}</option>`);
    projSel.innerHTML = opts.join("");
    projSel.value = graphState.filters.project || "";
  }

  const relSel = $("graph-filter-rel");
  if (relSel) {
    const rels = graphState.data?.rels?.length ? graphState.data.rels : GRAPH_RELS;
    relSel.innerHTML = `<option value="">${esc(t("全部关系", "All relations"))}</option>`
      + rels.map((r) => `<option value="${esc(r)}">${esc(relLabel(r))}</option>`).join("");
    relSel.value = graphState.filters.rel || "";
  }

  const kindsEl = $("graph-filter-kinds");
  if (kindsEl) {
    const kinds = graphState.data?.kinds?.length ? graphState.data.kinds : GRAPH_KINDS;
    const active = graphState.filters.kinds;
    kindsEl.innerHTML = kinds.map((k) => {
      const on = !active || active.includes(k);
      return `<button type="button" class="chip${on ? " on" : ""}" data-graph-kind="${esc(k)}">${esc(kindLabel(k))}</button>`;
    }).join("");
    kindsEl.querySelectorAll("button[data-graph-kind]").forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.graphKind;
        const curr = graphState.filters.kinds ? [...graphState.filters.kinds] : [...kinds];
        const next = curr.includes(k) ? curr.filter((x) => x !== k) : [...curr, k];
        graphState.filters.kinds = next.length === kinds.length ? null : next;
        renderGraphControls();
        updateGraphResults();
        drawGraph();
      };
    });
  }

  if ($("graph-search-input")) {
    $("graph-search-input").placeholder = t("搜索记忆或输入 #编号", "Search memories or enter #id");
  }
  if ($("graph-hint")) {
    $("graph-hint").textContent = t(
      "空白处拖动平移 · 滚轮缩放 · 点击节点或连边查看详情",
      "Drag empty space to pan · Scroll to zoom · Click a node or edge for details"
    );
  }
}

function drawGraph() {
  const canvas = $("graph-canvas");
  if (!canvas) return;
  canvas.dataset.zoom = graphState.cam.zoom.toFixed(3);
  canvas.dataset.camX = graphState.cam.x.toFixed(1);
  canvas.dataset.camY = graphState.cam.y.toFixed(1);
  const { visNodes, visEdges } = visibleGraphSubset();
  if ($("graph-stats")) {
    $("graph-stats").textContent = isEn()
      ? `${visNodes.length} nodes · ${visEdges.length} edges`
      : `${visNodes.length} 节点 · ${visEdges.length} 边`;
  }
  const statusEl = $("graph-status");
  const wrapEl = $("graph-canvas-wrap");
  const showTourExample = false;
  let tourOverlay = $("graph-tour-empty");
  if (showTourExample && wrapEl) {
    if (!tourOverlay) {
      tourOverlay = document.createElement("div");
      tourOverlay.id = "graph-tour-empty";
      tourOverlay.className = "graph-tour-empty";
      tourOverlay.setAttribute("data-tour-example", "graph");
      tourOverlay.setAttribute("aria-hidden", "true");
      wrapEl.appendChild(tourOverlay);
    }
    tourOverlay.innerHTML = `
      <span class="example-badge">${esc(t("示例", "Example"))}</span>
      <svg class="graph-tour-svg" viewBox="0 0 160 76" aria-hidden="true" focusable="false">
        <line x1="24" y1="42" x2="64" y2="20" stroke="var(--line)" stroke-width="1.5"/>
        <line x1="64" y1="20" x2="108" y2="30" stroke="var(--line)" stroke-width="1.5"/>
        <line x1="24" y1="42" x2="68" y2="58" stroke="var(--line)" stroke-width="1.5"/>
        <line x1="68" y1="58" x2="108" y2="30" stroke="var(--line)" stroke-width="1.5"/>
        <line x1="108" y1="30" x2="138" y2="52" stroke="var(--line)" stroke-width="1.5"/>
        <circle cx="24" cy="42" r="6.5" fill="var(--accent)" stroke="var(--panel)" stroke-width="1.5"/>
        <circle cx="64" cy="20" r="5.5" fill="var(--warn)" stroke="var(--panel)" stroke-width="1.5"/>
        <circle cx="68" cy="58" r="5.5" fill="var(--muted)" stroke="var(--panel)" stroke-width="1.5"/>
        <circle cx="108" cy="30" r="7" fill="var(--ok)" stroke="var(--panel)" stroke-width="1.5"/>
        <circle cx="138" cy="52" r="5.5" fill="var(--err)" stroke="var(--panel)" stroke-width="1.5"/>
      </svg>
      <p class="graph-tour-hint">${esc(t("暂无记忆，后续对话将在这里连成星图。", "No memories yet — future conversations will appear here as a connected star chart."))}</p>`;
    if (statusEl) statusEl.style.display = "none";
  } else {
    if (tourOverlay) tourOverlay.remove();
    if (statusEl) {
      if (graphState.error) {
        statusEl.textContent = graphState.error;
        statusEl.style.display = "";
      } else if (!graphState.data) {
        statusEl.textContent = t("载入星图中…", "Loading star chart…");
        statusEl.style.display = "";
      } else if (!visNodes.length) {
        statusEl.textContent = t("当前筛选条件下暂无记忆节点", "No memory nodes match the current filter");
        statusEl.style.display = "";
      } else {
        statusEl.style.display = "none";
      }
    }
  }

  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!ctx) return;
  const { width, height } = canvasMetrics();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  // Subtle background star grid
  ctx.strokeStyle = "rgba(106, 169, 255, 0.05)";
  ctx.lineWidth = 1;
  const step = 64 * Math.max(0.5, Math.min(2, graphState.cam.zoom));
  const offX = ((width / 2 - graphState.cam.x * graphState.cam.zoom) % step + step) % step;
  const offY = ((height / 2 - graphState.cam.y * graphState.cam.zoom) % step + step) % step;
  for (let x = offX; x < width; x += step) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
  }
  for (let y = offY; y < height; y += step) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
  }

  // Edges
  for (const e of visEdges) {
    const a = graphState.byId.get(e.src);
    const b = graphState.byId.get(e.dst);
    if (!a || !b) continue;
    const p1 = worldToScreen(a.wx, a.wy, width, height);
    const p2 = worldToScreen(b.wx, b.wy, width, height);
    const active = graphState.selectedEdgeKey === e.key || graphState.hoverEdgeKey === e.key
      || graphState.selectedNodeId === e.src || graphState.selectedNodeId === e.dst;
    ctx.beginPath();
    ctx.moveTo(p1.sx, p1.sy);
    ctx.lineTo(p2.sx, p2.sy);
    ctx.strokeStyle = REL_COLOR[e.rel] || "#6aa9ff";
    ctx.globalAlpha = active ? 0.95 : 0.42;
    ctx.lineWidth = active ? 2.4 : 1.3;
    ctx.stroke();

    // Direction tick near dst
    const dx = p2.sx - p1.sx;
    const dy = p2.sy - p1.sy;
    const len = Math.hypot(dx, dy) || 1;
    if (len > 18) {
      const ux = dx / len;
      const uy = dy / len;
      const ax = p2.sx - ux * 11;
      const ay = p2.sy - uy * 11;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax - ux * 6 + uy * 3.5, ay - uy * 6 - ux * 3.5);
      ctx.lineTo(ax - ux * 6 - uy * 3.5, ay - uy * 6 + ux * 3.5);
      ctx.closePath();
      ctx.fillStyle = REL_COLOR[e.rel] || "#6aa9ff";
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Nodes
  for (const n of visNodes) {
    const { sx, sy } = worldToScreen(n.wx, n.wy, width, height);
    if (sx < -40 || sy < -40 || sx > width + 40 || sy > height + 40) continue;
    const selected = graphState.selectedNodeId === n.id;
    const hovered = graphState.hoverNodeId === n.id;
    const r = Math.min(11, 5 + Math.sqrt(n.degree)) * Math.max(0.75, Math.min(1.35, graphState.cam.zoom * 0.9));
    const color = KIND_COLOR[n.kind] || "#6aa9ff";

    if (selected || hovered) {
      ctx.beginPath();
      ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(106, 169, 255, 0.25)";
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (selected || hovered || graphState.cam.zoom >= 1.1) {
      ctx.font = "11px ui-monospace, monospace";
      ctx.fillStyle = "#e7eaf1";
      ctx.fillText(`#${n.id}`, sx + r + 4, sy + 4);
    }
  }
  ctx.restore();
  if (onboardingOpen && activeTab === "graph") scheduleSpotlightReposition();
}

function hitTestGraph(clientX, clientY) {
  const canvas = $("graph-canvas");
  if (!canvas) return null;
  const { width, height, rect } = canvasMetrics();
  const lx = clientX - (rect?.left || 0);
  const ly = clientY - (rect?.top || 0);
  const { visNodes, visEdges } = visibleGraphSubset();

  let bestNode = null;
  let bestDist = 16;
  for (const n of visNodes) {
    const { sx, sy } = worldToScreen(n.wx, n.wy, width, height);
    const d = Math.hypot(lx - sx, ly - sy);
    if (d <= bestDist) {
      bestDist = d;
      bestNode = n;
    }
  }
  if (bestNode) return { type: "node", node: bestNode };

  let bestEdge = null;
  let bestEdgeDist = 10;
  for (const e of visEdges) {
    const a = graphState.byId.get(e.src);
    const b = graphState.byId.get(e.dst);
    if (!a || !b) continue;
    const p1 = worldToScreen(a.wx, a.wy, width, height);
    const p2 = worldToScreen(b.wx, b.wy, width, height);
    const dx = p2.sx - p1.sx;
    const dy = p2.sy - p1.sy;
    const l2 = dx * dx + dy * dy;
    const tProj = l2 ? Math.max(0, Math.min(1, ((lx - p1.sx) * dx + (ly - p1.sy) * dy) / l2)) : 0;
    const px = p1.sx + tProj * dx;
    const py = p1.sy + tProj * dy;
    const d = Math.hypot(lx - px, ly - py);
    if (d <= bestEdgeDist) {
      bestEdgeDist = d;
      bestEdge = e;
    }
  }
  if (bestEdge) return { type: "edge", edge: bestEdge };
  return null;
}

function closeGraphInspector() {
  graphState.selectedNodeId = null;
  graphState.selectedEdgeKey = null;
  const ws = document.querySelector(".graph-workspace");
  const ins = $("graph-inspector");
  if (ws) ws.classList.remove("has-inspector");
  if (ins) ins.hidden = true;
  updateGraphResults();
  drawGraph();
}

async function selectGraphNode(id) {
  const node = graphState.byId.get(id);
  if (!node) return;
  graphState.selectedNodeId = id;
  for (const row of document.querySelectorAll(".graph-result")) {
    row.setAttribute("aria-pressed", String(Number(row.dataset.atom) === id));
  }
  graphState.selectedEdgeKey = null;
  const ws = document.querySelector(".graph-workspace");
  const ins = $("graph-inspector");
  const body = $("graph-inspector-body");
  if (ws) ws.classList.add("has-inspector");
  if (ins) ins.hidden = false;
  $("graph-inspector-title").textContent = `#${node.id} · ${kindLabel(node.kind)}`;

  const connected = graphState.adjacency.get(id) || [];
  const renderNodeBody = (detail = null) => {
    const edgesHtml = connected.length
      ? connected.map((e) => {
          const otherId = e.src === id ? e.dst : e.src;
          const other = graphState.byId.get(otherId);
          const dir = e.src === id ? "→" : "←";
          return `<button type="button" class="graph-edge-item" data-edge-key="${esc(e.key)}">
            <span>${dir} #${otherId} ${esc((other?.text || "").slice(0, 34))}</span>
            <span class="pill">${esc(relLabel(e.rel))}</span>
          </button>`;
        }).join("")
      : `<div class="sub">${esc(t("暂无关联边", "No connected edges"))}</div>`;

    const artBlock = detail?.artifact
      ? `<div><label class="ems-label">${esc(t("关联材料", "Artifact"))}</label><div class="archive-doc">${esc(detail.artifact)}</div></div>`
      : "";

    body.innerHTML = `
      <div class="row">
        <span class="pill">${esc(kindLabel(node.kind))}</span>
        <span class="pill">${esc(node.project || t("未归类", "Uncategorized"))}</span>
      </div>
      <div class="sub">${esc(when(node.ts))}${node.session ? " · " + esc(node.session) : ""}</div>
      ${node.user_cue ? `<strong class="graph-cue">${esc(node.user_cue)}</strong>` : ""}
      <div class="archive-doc">${esc(node.text)}</div>
      <button class="btn" type="button" id="graph-edit">${esc(t("编辑记忆", "Edit memory"))}</button>
      <form id="graph-edit-form" hidden>
        <label class="ems-label">${esc(t("用户诉求", "User request"))}<textarea class="ems-input" name="user_cue" maxlength="500" rows="2">${esc(node.user_cue || "")}</textarea></label>
        <label class="ems-label">${esc(t("正文", "Memory"))}<textarea class="ems-input" name="text" maxlength="500" required rows="4">${esc(node.text)}</textarea></label>
        <button class="btn" type="submit">${esc(t("保存", "Save"))}</button>
        <button class="btn ghost" type="reset">${esc(t("取消", "Cancel"))}</button>
      </form>
      ${artBlock}
      <div>
        <label class="ems-label" style="margin-top:4px">${esc(t("关联关系边", "Connected edges"))} (${connected.length})</label>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px">${edgesHtml}</div>
      </div>
      <div class="graph-node-forget" style="margin-top:10px">
        <button type="button" class="btn danger" id="graph-node-forget-btn" data-forget-event="${esc(node.id)}">${esc(t("遗忘此记忆", "Forget this memory"))}</button>
        <div class="ems-error" id="graph-node-forget-confirm" data-forget-confirm hidden style="margin-top:8px">
          <div>${esc(t("确认遗忘这条记忆？相关连边和整理证据会一并移除", "Forget this memory? Related edges and organization evidence will also be removed."))}</div>
          <div class="row" style="margin-top:8px">
            <button type="button" class="btn" id="graph-node-forget-cancel">${esc(t("取消", "Cancel"))}</button>
            <button type="button" class="btn danger" id="graph-node-forget-submit" data-forget-confirm-submit>${esc(t("确认遗忘", "Forget"))}</button>
          </div>
        </div>
        <div class="sub" id="graph-node-forget-msg" data-forget-error role="alert" hidden style="margin-top:6px"></div>
      </div>`;
    const form = $("graph-edit-form");
    const edit = $("graph-edit");
    edit.onclick = () => { edit.hidden = true; form.hidden = false; form.elements.user_cue.focus(); };
    form.onreset = () => { edit.hidden = false; form.hidden = true; };
    form.onsubmit = async event => {
      event.preventDefault();
      const cue = form.elements.user_cue.value.trim() || null;
      const text = form.elements.text.value.trim();
      if (!text) return;
      const changes = { id };
      if (text !== node.text) changes.text = text;
      if (cue !== (node.user_cue || null)) changes.user_cue = cue;
      if (Object.keys(changes).length === 1) { form.reset(); return; }
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        await api("/api/mem/graph/event", changes);
        Object.assign(node, changes);
        updateGraphResults();
        if (graphState.selectedNodeId === id) renderNodeBody(detail);
      } catch (error) { toast(error.message, "err"); }
      finally { submit.disabled = false; }
    };
    const forgetBtn = body.querySelector("#graph-node-forget-btn");
    const forgetConfirm = body.querySelector("#graph-node-forget-confirm");
    const forgetMsg = body.querySelector("#graph-node-forget-msg");
    const forgetSubmit = body.querySelector("#graph-node-forget-submit");
    const forgetCancel = body.querySelector("#graph-node-forget-cancel");
    const showForgetMsg = (msg) => {
      if (!forgetMsg) return;
      forgetMsg.textContent = msg || "";
      forgetMsg.hidden = !msg;
    };
    if (forgetBtn && forgetConfirm) {
      forgetBtn.onclick = () => {
        showForgetMsg("");
        forgetConfirm.hidden = false;
        forgetBtn.hidden = true;
      };
    }
    if (forgetCancel) {
      forgetCancel.onclick = () => {
        forgetConfirm.hidden = true;
        if (forgetBtn) forgetBtn.hidden = false;
        showForgetMsg("");
      };
    }
    if (forgetSubmit) {
      forgetSubmit.onclick = async () => {
        forgetSubmit.disabled = true;
        showForgetMsg("");
        try {
          await api(`/api/mem/events/${encodeURIComponent(node.id)}/forget`, {});
          toast(t("已遗忘", "Memory forgotten"), "ok");
          graphState.semanticHits = null;
          if ($("graph-search-input")) $("graph-search-input").value = "";
          if ($("graph-search-clear")) $("graph-search-clear").style.display = "none";
          closeGraphInspector();
          await refreshGraph();
          await refreshOverview().catch(() => {});
        } catch (e) {
          showForgetMsg(t("遗忘失败：", "Could not forget memory: ") + String(e?.message || e));
          forgetSubmit.disabled = false;
        }
      };
    }
    body.querySelectorAll("button[data-edge-key]").forEach((btn) => {
      btn.onclick = () => {
        const edge = graphState.edges.find((e) => e.key === btn.dataset.edgeKey);
        if (edge) selectGraphEdge(edge);
      };
    });
  };

  renderNodeBody();
  drawGraph();

  try {
    const detail = await api(`/api/mem/events/${encodeURIComponent(id)}`);
    if (graphState.selectedNodeId === id && detail && $("graph-edit-form")?.hidden) renderNodeBody(detail);
  } catch { /* fallback to graph node payload */ }
}

function selectGraphEdge(edge) {
  if (!edge) return;
  graphState.selectedEdgeKey = edge.key;
  graphState.selectedNodeId = null;
  const ws = document.querySelector(".graph-workspace");
  const ins = $("graph-inspector");
  const body = $("graph-inspector-body");
  if (ws) ws.classList.add("has-inspector");
  if (ins) ins.hidden = false;
  $("graph-inspector-title").textContent = `${relLabel(edge.rel)} · #${edge.src} → #${edge.dst}`;

  const srcNode = graphState.byId.get(edge.src);
  const dstNode = graphState.byId.get(edge.dst);
  const confText = edge.conf != null && Number.isFinite(Number(edge.conf)) ? Number(edge.conf).toFixed(3) : "—";
  const byText = edge.decided_by === "human"
    ? t("人工", "Human")
    : (edge.decided_by ? t("模型判定", "Model") : "—");

  body.innerHTML = `
    <div class="row">
      <span class="pill">${esc(relLabel(edge.rel))}</span>
      <span class="pill">${esc(t("置信度", "Confidence"))} ${esc(confText)}</span>
      <span class="pill">${esc(byText)}</span>
    </div>
    <div>
      <label class="ems-label">#${esc(edge.src)} (${esc(t("后一条", "Source"))})</label>
      <button type="button" class="graph-edge-item" data-jump-node="${esc(edge.src)}">
        <span>${esc(srcNode?.text || "")}</span>
      </button>
    </div>
    <div>
      <label class="ems-label">#${esc(edge.dst)} (${esc(t("前一条", "Target"))})</label>
      <button type="button" class="graph-edge-item" data-jump-node="${esc(edge.dst)}">
        <span>${esc(dstNode?.text || "")}</span>
      </button>
    </div>
    <div class="row" style="margin-top:6px">
      <button type="button" class="btn danger" id="graph-edge-delete-btn">${esc(t("删除这条关系边", "Remove edge"))}</button>
    </div>`;

  body.querySelectorAll("button[data-jump-node]").forEach((btn) => {
    btn.onclick = () => selectGraphNode(Number(btn.dataset.jumpNode));
  });

  body.querySelector("#graph-edge-delete-btn").onclick = async () => {
    const btn = body.querySelector("#graph-edge-delete-btn");
    btn.disabled = true;
    try {
      await api("/api/mem/graph/edge/delete", { src: edge.src, dst: edge.dst, rel: edge.rel });
      toast(t("已删除关系边", "Edge removed"), "ok");
      closeGraphInspector();
      await refreshGraph();
    } catch (e) {
      toast(e.message, "err");
      btn.disabled = false;
    }
  };
  drawGraph();
}

async function refreshGraph() {
  graphState.loading = true;
  try {
    const raw = await api("/api/mem/graph");
    graphState.error = "";
    graphState.loading = false;
    buildGraphModel(raw);
    renderGraphControls();
    resetGraphView();
  } catch (e) {
    graphState.loading = false;
    graphState.error = String(e.message || e);
    drawGraph();
    throw e;
  }
}

if ($("graph-inspector-close")) $("graph-inspector-close").onclick = closeGraphInspector;
if ($("graph-filter-project")) {
  $("graph-filter-project").onchange = () => {
    graphState.filters.project = $("graph-filter-project").value;
    closeGraphInspector();
    resetGraphView();
  };
}
if ($("graph-filter-rel")) {
  $("graph-filter-rel").onchange = () => {
    graphState.filters.rel = $("graph-filter-rel").value;
    closeGraphInspector();
    drawGraph();
  };
}
if ($("graph-reset-view")) $("graph-reset-view").onclick = resetGraphView;
if ($("graph-refresh")) $("graph-refresh").onclick = () => refreshGraph().catch((e) => toast(e.message, "err"));

if ($("graph-view-toggle")) $("graph-view-toggle").onclick = () => {
  graphState.list = !graphState.list;
  updateGraphResults();
  drawGraph();
};
if ($("graph-results")) $("graph-results").onclick = event => {
  const row = event.target.closest(".graph-result");
  if (row) selectGraphNode(Number(row.dataset.atom));
};

function clearGraphSearch() {
  ++graphState.searchSeq;
  $("graph-search-input").value = "";
  $("graph-search-clear").style.display = "none";
  graphState.semanticHits = null;
  graphState.list = false;
  closeGraphInspector();
  resetGraphView();
}
if ($("graph-search-clear")) $("graph-search-clear").onclick = clearGraphSearch;
if ($("graph-search-form")) {
  $("graph-search-form").onsubmit = async (e) => {
    e.preventDefault();
    const q = $("graph-search-input").value.trim();
    if (!q) return clearGraphSearch();
    const seq = ++graphState.searchSeq;
    const range = q.match(/^#?(\d+)(?:\s*[-~–—]\s*#?(\d+))?$/);
    try {
      let hits;
      if (range) {
        const a = Number(range[1]), b = Number(range[2] || range[1]);
        hits = graphState.nodes.filter(n => n.id >= Math.min(a, b) && n.id <= Math.max(a, b)).sort((a, b) => a.id - b.id);
      } else {
        const res = await api("/api/mem/graph/semantic", { q, top: 20, mode: "recall" });
        hits = res.hits;
      }
      if (seq !== graphState.searchSeq) return;
      graphState.semanticHits = new Map(hits.map(h => [Number(h.id), h]));
      graphState.list = true;
      $("graph-search-clear").style.display = "";
      $("graph-results").scrollTop = 0;
      closeGraphInspector();
      resetGraphView();
      if (range && !range[2] && hits.length === 1) selectGraphNode(hits[0].id);
    } catch (error) {
      if (seq === graphState.searchSeq) toast(error.message, "err");
    }
  };
}

if ($("graph-canvas")) {
  const canvas = $("graph-canvas");
  canvas.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    graphState.dragging = true;
    graphState.didDrag = false;
    graphState.dragStart = {
      x: e.clientX,
      y: e.clientY,
      camX: graphState.cam.x,
      camY: graphState.cam.y,
    };
    canvas.classList.add("dragging");
  });
  window.addEventListener("mousemove", (e) => {
    if (!graphState.dragging) return;
    const dx = e.clientX - graphState.dragStart.x;
    const dy = e.clientY - graphState.dragStart.y;
    if (Math.hypot(dx, dy) > 4) graphState.didDrag = true;
    if (graphState.didDrag) {
      graphState.cam.x = graphState.dragStart.camX - dx / graphState.cam.zoom;
      graphState.cam.y = graphState.dragStart.camY - dy / graphState.cam.zoom;
      drawGraph();
    }
  });
  window.addEventListener("mouseup", (e) => {
    if (!graphState.dragging) return;
    const wasDrag = graphState.didDrag;
    graphState.dragging = false;
    canvas.classList.remove("dragging");
    if (!wasDrag && e.target === canvas) {
      const hit = hitTestGraph(e.clientX, e.clientY);
      if (hit?.type === "node") selectGraphNode(hit.node.id);
      else if (hit?.type === "edge") selectGraphEdge(hit.edge);
      else closeGraphInspector();
    }
  });
  canvas.addEventListener("mousemove", (e) => {
    if (graphState.dragging) return;
    const hit = hitTestGraph(e.clientX, e.clientY);
    const nextNode = hit?.type === "node" ? hit.node.id : null;
    const nextEdge = hit?.type === "edge" ? hit.edge.key : null;
    if (nextNode !== graphState.hoverNodeId || nextEdge !== graphState.hoverEdgeKey) {
      graphState.hoverNodeId = nextNode;
      graphState.hoverEdgeKey = nextEdge;
      canvas.style.cursor = hit ? "pointer" : "default";
      drawGraph();
    }
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const nextZoom = Math.max(0.15, Math.min(5, graphState.cam.zoom * factor));
    const { width, height, rect } = canvasMetrics();
    const mx = (e.clientX || 0) - (rect?.left || 0);
    const my = (e.clientY || 0) - (rect?.top || 0);
    const wx = graphState.cam.x + (mx - width / 2) / graphState.cam.zoom;
    const wy = graphState.cam.y + (my - height / 2) / graphState.cam.zoom;
    graphState.cam.zoom = nextZoom;
    graphState.cam.x = wx - (mx - width / 2) / nextZoom;
    graphState.cam.y = wy - (my - height / 2) / nextZoom;
    drawGraph();
  }, { passive: false });
}

/* ------------------------------------------------------------------ backends */

const TEMPLATES = {
  cloud: `# 云端 Jev / System One 端点
protocol: systemone
model: jev-latest
base_url: https://api.typesafe.ai
api_key_env: TYPESAFE_API_KEY
license: proprietary
note: 官方托管；没 key 时探活记 needs_key
`,
  lmstudio: `# LM Studio（或任何已装好的本地服务）：我们不启动它
protocol: systemone
model: lev
external: true
base_url: http://127.0.0.1:1234
note: LM Studio 里要先加载一个 decision model
`,
  local: `# 自己托管：daemon 有活时才拉起 llama-server
protocol: systemone
model: lev
weights: ../../models/lev/lev-Q4_K_M.gguf
launch: auto
port: 0
license: apache-2.0
`,
};

const FALLBACK_EXTERNAL_TEMPLATES = {
  lmstudio: {
    label: "lmstudio · LM Studio 本地服务",
    enLabel: "lmstudio · LM Studio local server",
    base_url: "http://127.0.0.1:1234",
    model: "lev",
    api_key_env: "",
    protocol: "systemone",
    external: true,
  },
  "local-judge": {
    label: "local-judge · 本机独立 Judge 服务",
    enLabel: "local-judge · Local standalone judge",
    base_url: "http://127.0.0.1:18090",
    model: "local-judge",
    api_key_env: "",
    protocol: "systemone",
    external: true,
  },
  startlux: {
    label: "startlux · StartLux 4B Instant",
    enLabel: "startlux · StartLux 4B Instant",
    base_url: "http://127.0.0.1:18090",
    model: "StartLux-Decision-v1.1-4B-Instant",
    api_key_env: "",
    protocol: "systemone",
    external: true,
  },
  typesafe: {
    label: "typesafe · TypeSafe Cloud",
    enLabel: "typesafe · TypeSafe Cloud",
    base_url: "https://api.typesafe.ai",
    model: "jev-latest",
    api_key_env: "TYPESAFE_API_KEY",
    protocol: "systemone",
    external: false,
  },
  "openai-compatible": {
    label: "openai-compatible · OpenAI Decisions 兼容",
    enLabel: "openai-compatible · OpenAI Decisions compatible",
    base_url: "http://127.0.0.1:1234",
    model: "gpt-6-luna",
    api_key_env: "OPENAI_API_KEY",
    protocol: "openai-decisions",
    external: true,
  },
};

let externalTemplates = { ...FALLBACK_EXTERNAL_TEMPLATES };
let chainDraft = [];
let packData = [];
let packNames = [];

function syncExternalTemplates(apiTemplates) {
  externalTemplates = { ...FALLBACK_EXTERNAL_TEMPLATES };
  if (apiTemplates && typeof apiTemplates === "object") {
    for (const [id, spec] of Object.entries(apiTemplates)) {
      if (spec && typeof spec === "object") {
        externalTemplates[id] = { ...(externalTemplates[id] || {}), ...spec };
      }
    }
  }
  const sel = $("tpl-kind");
  if (!sel) return;
  const current = sel.value || "lmstudio";
  sel.innerHTML = Object.entries(externalTemplates)
    .map(([id, spec]) => {
      const lbl = isEn() ? (spec.enLabel || spec.label || id) : (spec.label || id);
      return `<option value="${esc(id)}">${esc(lbl)}</option>`;
    })
    .join("");
  if (externalTemplates[current]) sel.value = current;
}

function applyExternalTemplateFields(templateId, forceName = false) {
  const spec = externalTemplates[templateId];
  if (!spec) return;
  const nameEl = $("tpl-name");
  const prevNames = new Set(Object.keys(externalTemplates));
  if (forceName || !nameEl.value.trim() || prevNames.has(nameEl.value.trim())) {
    nameEl.value = templateId;
  }
  $("tpl-url").value = spec.base_url || "";
  $("tpl-model").value = spec.model || "";
  $("tpl-key-env").value = spec.api_key_env || "";
}

function buildLegacyExternalYaml(templateId, baseUrl, model, apiKeyEnv) {
  const spec = externalTemplates[templateId] || {};
  const protocol = spec.protocol || (templateId === "openai-compatible" ? "openai-decisions" : "systemone");
  const lines = [
    `protocol: ${protocol}`,
    `model: ${model || spec.model || "lev"}`,
    `base_url: ${baseUrl || spec.base_url || ""}`,
  ];
  const isExternal = spec.external !== undefined ? Boolean(spec.external) : !apiKeyEnv && templateId !== "typesafe";
  if (isExternal) lines.push("external: true");
  if (apiKeyEnv) lines.push(`api_key_env: ${apiKeyEnv}`);
  return lines.join("\n") + "\n";
}

async function refreshBackends() {
  const [packs, config, models] = await Promise.all([
    api("/api/packs"), api("/api/config"), api("/api/models").catch(() => null)]);
  packData = packs.packs || [];
  packNames = packData.map((p) => p.name);
  chainDraft = [...((config.effective?.decision?.backends) || [])];
  syncExternalTemplates(models?.presets?.external_templates);
  if (packs.problems?.length) toast(t("有配置加载失败：\n", "Failed to load some backends:\n") + packs.problems.join("\n"), "err");
  renderChain();
  renderPacks(packs.dir);
}

let packDragName = null;
const expandedPackNames = new Set();

function renderChain() {
  renderPacks();
}

let chainSaveSeq = 0;

async function saveChainAuto(nextChain) {
  const seq = ++chainSaveSeq;
  const prev = chainDraft.slice();
  chainDraft = nextChain.slice();
  renderPacks();
  try {
    await api("/api/config", { decision: { backends: chainDraft } });
    if (seq !== chainSaveSeq) return;
    toast(t("链路顺序已保存（下一次 pass 生效）", "Chain order saved (applies on next pass)"), "ok");
    refreshBackends();
  } catch (e) {
    if (seq !== chainSaveSeq) return;
    chainDraft = prev;
    renderPacks();
    toast(e.message, "err");
  }
}

function renderPacks(dir) {
  const list = $("pack-list");
  if (!list) return;
  if (!packData.length) {
    list.innerHTML = `<div class="card sub">${esc(dir || "")} ${esc(t("里还没有后端", "has no backends yet"))}</div>`;
    return;
  }
  const byName = new Map(packData.map((p) => [p.name, p]));
  const enabled = chainDraft.map((n) => byName.get(n)).filter(Boolean);
  const enabledSet = new Set(enabled.map((p) => p.name));
  const disabled = packData.filter((p) => !enabledSet.has(p.name)).sort((a, b) => a.name.localeCompare(b.name));
  list.innerHTML = "";

  const appendPackRow = (p, idx, isEnabled) => {
    const wrap = document.createElement("div");
    wrap.className = "ems-node-item";
    const row = document.createElement("div");
    row.className = `ems-node-row${isEnabled ? "" : " is-disabled"}`;
    row.dataset.packRow = p.name;
    row.dataset.enabled = String(isEnabled);
    if (isEnabled && enabled.length > 1) row.draggable = true;

    const up = p.running === true ? `<span class="tag up">${esc(t("运行中", "running"))} :${esc(p.port ?? "?")}</span>`
      : p.kind === "self" ? `<span class="tag down">${esc(t("未运行", "not running"))}</span>`
      : p.needs_key ? `<span class="tag down">${esc(t("缺 key", "needs key"))}</span>` : "";
    const meta = [p.protocol, p.model || "?", p.url || p.weights || "", p.license || ""].filter(Boolean).join(" · ");

    row.innerHTML = `
      ${isEnabled ? `<span class="ems-drag-handle" aria-hidden="true">⋮⋮</span>` : ""}
      <span class="ems-node-rank${isEnabled ? "" : " muted"}">${isEnabled ? idx + 1 : "—"}</span>
      <button type="button" class="ems-node-main" data-act="toggle-detail" aria-expanded="${expandedPackNames.has(p.name)}">
        <span class="ems-node-title">
          <strong>${esc(p.name)}</strong>
          <span class="tag ${p.kind === "self" ? "self" : ""}">${esc(p.kind)}</span>
          ${up}
        </span>
        <span class="ems-node-meta">${esc(meta)}</span>
      </button>
      <div class="ems-node-slide">
        <button type="button" class="btn${isEnabled ? "" : " primary"}" data-act="toggle-chain" data-toggle-pack="${esc(p.name)}">${esc(t(isEnabled ? "禁用" : "启用", isEnabled ? "Disable" : "Enable"))}</button>
      </div>`;

    const detail = document.createElement("div");
    detail.className = "ems-node-detail";
    detail.hidden = !expandedPackNames.has(p.name);
    detail.innerHTML = `
      <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:8px">
        <button type="button" class="btn${isEnabled ? "" : " primary"}" data-act="detail-toggle-chain">${esc(t(isEnabled ? "禁用" : "启用", isEnabled ? "Disable" : "Enable"))}</button>
        <button type="button" class="btn ghost" data-act="probe">${esc(t("探活", "Probe"))}</button>
        ${p.kind === "self" ? `<button type="button" class="btn" data-act="start">${esc(t("启动", "Start"))}</button>
        <button type="button" class="btn" data-act="stop">${esc(t("停止", "Stop"))}</button>` : ""}
        <span style="flex:1"></span>
        <button type="button" class="btn danger" data-act="delete">${esc(t("删除", "Delete"))}</button>
      </div>
      <div class="ems-field">
        <label class="ems-label">config.yaml</label>
        <textarea class="ems-input" spellcheck="false" data-cfg="1" rows="7">${esc(p.config || "")}</textarea>
      </div>
      <div class="row" style="margin-top:8px">
        <button type="button" class="btn primary" data-act="save">${esc(t("保存", "Save"))}</button>
        <span class="hint" style="margin:0">${esc(t("保存的就是这份文件本身，注释会原样留下。", "Saves this file directly while preserving comments."))}</span>
      </div>`;

    const doToggleChain = (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      const next = isEnabled
        ? chainDraft.filter((n) => n !== p.name)
        : [...chainDraft.filter((n) => n !== p.name), p.name];
      saveChainAuto(next);
    };

    const mainBtn = row.querySelector('[data-act="toggle-detail"]');
    mainBtn.onclick = () => {
      const open = detail.hidden;
      detail.hidden = !open;
      mainBtn.setAttribute("aria-expanded", String(open));
      if (open) expandedPackNames.add(p.name);
      else expandedPackNames.delete(p.name);
    };
    row.querySelector('[data-act="toggle-chain"]').onclick = doToggleChain;
    detail.querySelector('[data-act="detail-toggle-chain"]').onclick = doToggleChain;
    detail.querySelector('[data-act="probe"]').onclick = () => probe(p.name);
    detail.querySelector('[data-act="delete"]').onclick = () => remove(p.name);
    if (p.kind === "self") {
      detail.querySelector('[data-act="start"]').onclick = () => backend(p.name, "start");
      detail.querySelector('[data-act="stop"]').onclick = () => backend(p.name, "stop");
    }
    detail.querySelector('[data-act="save"]').onclick =
      () => savePack(p.name, detail.querySelector("[data-cfg]").value);

    if (isEnabled && enabled.length > 1) {
      row.ondragstart = (e) => {
        packDragName = p.name;
        row.classList.add("dragging");
        try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", p.name); } catch {}
      };
      row.ondragover = (e) => {
        if (!packDragName || packDragName === p.name) return;
        e.preventDefault();
        row.classList.add("drag-over");
      };
      row.ondragleave = (e) => {
        if (row.contains(e.relatedTarget)) return;
        row.classList.remove("drag-over");
      };
      row.ondrop = (e) => {
        e.preventDefault();
        row.classList.remove("drag-over");
        const source = packDragName || (() => { try { return e.dataTransfer.getData("text/plain"); } catch { return ""; } })();
        packDragName = null;
        if (!source || source === p.name) return;
        const current = enabled.map((item) => item.name);
        const fromIdx = current.indexOf(source);
        const toIdx = current.indexOf(p.name);
        if (fromIdx < 0 || toIdx < 0) return;
        const next = current.slice();
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        saveChainAuto(next);
      };
      row.ondragend = () => {
        packDragName = null;
        row.classList.remove("dragging");
        list.querySelectorAll(".drag-over").forEach((node) => node.classList.remove("drag-over"));
      };
    }

    wrap.appendChild(row);
    wrap.appendChild(detail);
    list.appendChild(wrap);
  };

  if (enabled.length) {
    enabled.forEach((p, idx) => appendPackRow(p, idx, true));
  } else {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.style.margin = "2px 0 4px";
    empty.textContent = t("当前未启用任何后端节点，将使用默认单端点配置。", "No backend nodes enabled; using default single endpoint.");
    list.appendChild(empty);
  }

  if (disabled.length) {
    const div = document.createElement("div");
    div.className = "ems-node-divider";
    div.innerHTML = `<span>${esc(t("已禁用", "Disabled"))}</span>`;
    list.appendChild(div);
    disabled.forEach((p, idx) => appendPackRow(p, idx, false));
  }
}

async function probe(name) {
  try {
    const r = await api(`/api/backends/${encodeURIComponent(name)}/probe`, {});
    toast(r.ok
      ? `${name} ${t("可用", "reachable")}（${r.protocol}）`
      : `${name} ${t("不可用", "unreachable")}：${r.reason || t("无响应", "no response")}`,
      r.ok ? "ok" : "err");
  } catch (e) { toast(e.message, "err"); }
}

async function backend(name, action) {
  try {
    const r = await api(`/api/backends/${encodeURIComponent(name)}/${action}`, {});
    toast(`${name} ${action}: ${r.error ? r.error : "ok"}`, r.error ? "err" : "ok");
    refreshBackends();
  } catch (e) { toast(e.message, "err"); }
}

async function savePack(name, text) {
  try {
    const r = await api(`/api/packs/${encodeURIComponent(name)}/config`, { text });
    toast(`${t("已保存", "Saved")} ${name}` + (r.warnings?.length ? "\n" + r.warnings.join("\n") : ""), "ok");
    refreshBackends();
  } catch (e) { toast(e.message, "err"); }
}

async function remove(name) {
  if (!confirm(t(`删除后端 ${name} 的整个目录？`, `Delete backend ${name} directory?`))) return;
  try {
    await api(`/api/packs/${encodeURIComponent(name)}/delete`, {});
  } catch (e) {
    if (!String(e.message).includes("链路") && !String(e.message).toLowerCase().includes("chain")) return toast(e.message, "err");
    if (!confirm(e.message + "\n" + t("仍然删除？", "Delete anyway?"))) return;
    try { await api(`/api/packs/${encodeURIComponent(name)}/delete`, { force: true }); }
    catch (e2) { return toast(e2.message, "err"); }
  }
  toast(`${t("已删除", "Deleted")} ${name}`, "ok");
  refreshBackends();
}

if ($("chain-add-btn")) {
  $("chain-add-btn").onclick = () => {
    const name = $("chain-add")?.value;
    if (name && !chainDraft.includes(name)) { chainDraft.push(name); renderChain(); }
  };
}

if ($("chain-save")) {
  $("chain-save").onclick = async () => {
    try {
      await api("/api/config", { decision: { backends: chainDraft } });
      toast(t("链路已保存（下一次 pass 生效）", "Chain saved (applies on next pass)"), "ok");
      refreshBackends();
    } catch (e) { toast(e.message, "err"); }
  };
}

if ($("new-mode-tpl") && $("new-mode-raw")) {
  $("new-mode-tpl").onclick = () => {
    $("new-mode-tpl").classList.add("on");
    $("new-mode-raw").classList.remove("on");
    $("new-tpl-pane").style.display = "";
    $("new-raw-pane").style.display = "none";
  };
  $("new-mode-raw").onclick = () => {
    $("new-mode-raw").classList.add("on");
    $("new-mode-tpl").classList.remove("on");
    $("new-raw-pane").style.display = "";
    $("new-tpl-pane").style.display = "none";
  };
}

if ($("tpl-kind")) {
  $("tpl-kind").onchange = () => applyExternalTemplateFields($("tpl-kind").value);
}

if ($("tpl-save")) {
  $("tpl-save").onclick = async () => {
    const template = $("tpl-kind").value;
    const name = $("tpl-name").value.trim();
    const base_url = $("tpl-url").value.trim();
    const model = $("tpl-model").value.trim();
    const api_key_env = $("tpl-key-env").value.trim();
    const auto_activate = $("tpl-auto-activate").checked;
    if (!name) return toast(t("先起个后端名称", "Enter a backend name first"), "err");
    if (!base_url) return toast(t("请填写服务地址", "Enter a service URL"), "err");
    try {
      try {
        await api("/api/packs", { name, template, base_url, model, api_key_env, auto_activate });
      } catch (err) {
        if (!String(err.message || "").includes("config 文本是空的")) throw err;
        const text = buildLegacyExternalYaml(template, base_url, model, api_key_env);
        await api("/api/packs", { name, text });
        if (auto_activate) {
          const cfg = await api("/api/config");
          const chain = [...(cfg.effective?.decision?.backends || [])];
          if (!chain.includes(name)) {
            chain.push(name);
            await api("/api/config", { decision: { backends: chain } });
          }
        }
      }
      toast(auto_activate
        ? t(`已创建 ${name} 并启用`, `Created and enabled ${name}`)
        : t(`已创建 ${name}`, `Created ${name}`), "ok");
      refreshBackends();
    } catch (e) { toast(e.message, "err"); }
  };
}

$("new-template").onchange = () => {
  $("new-config").value = TEMPLATES[$("new-template").value] || "";
};
$("new-config").value = TEMPLATES.cloud;

$("new-save").onclick = async () => {
  const name = $("new-name").value.trim();
  if (!name) return toast(t("先起个名字", "Enter a name first"), "err");
  try {
    await api("/api/packs", { name, text: $("new-config").value });
    toast(`${t("已创建", "Created")} ${name}`, "ok");
    $("new-name").value = "";
    refreshBackends();
  } catch (e) { toast(e.message, "err"); }
};

/* ------------------------------------------------------------------ models & engine */

const OFFICIAL_SOURCE = "https://huggingface.co";
const DOMESTIC_SOURCE = "https://hf-mirror.com";

let jobTimer = null;
let lastModelsData = null;
let lastConfigData = null;
const recallBudgetBaseline = {};
let mirrorCatalog = {};
let geekSeeded = false;
let pendingAutoActivate = "";

function firstPreset(group, preferredKey) {
  if (!group || typeof group !== "object") return null;
  if (preferredKey && group[preferredKey]) return group[preferredKey];
  const vals = Object.values(group);
  return vals.length ? vals[0] : null;
}

function syncMirrors(apiMirrors) {
  const select = $("qs-mirror");
  if (!select) return;
  const previous = select.value;
  mirrorCatalog = {
    official: { label: t("Hugging Face（官方）", "Hugging Face (Default)"), endpoint: apiMirrors?.huggingface?.endpoint || apiMirrors?.official?.endpoint || OFFICIAL_SOURCE },
  };
  if (!isEn()) mirrorCatalog["hf-mirror"] = { label: "国内镜像（hf-mirror.com）", endpoint: apiMirrors?.["hf-mirror"]?.endpoint || DOMESTIC_SOURCE };
  for (const id of ["qs-mirror", "qs-mirror-embed"]) {
    const el = $(id);
    if (!el) continue;
    const prev = el.value || previous || "official";
    el.replaceChildren(...Object.entries(mirrorCatalog).map(([key, source]) => new Option(source.label, key)),
      new Option(t("自定义地址", "Custom mirror URL"), "__custom__"));
    el.value = prev === "__custom__" || mirrorCatalog[prev] ? prev : "official";
  }
  if ($("qs-mirror-custom")) $("qs-mirror-custom").placeholder = "https://mirror.example.com";
  if ($("qs-mirror-embed-custom")) $("qs-mirror-embed-custom").placeholder = "https://mirror.example.com";
  updateMirrorInput();
}

function updateMirrorInput() {
  for (const [selId, wrapId] of [["qs-mirror", "qs-mirror-custom-wrap"], ["qs-mirror-embed", "qs-mirror-embed-custom-wrap"]]) {
    const sel = $(selId);
    const wrap = $(wrapId);
    if (!sel || !wrap) continue;
    wrap.style.display = sel.value === "__custom__" ? "" : "none";
  }
}

function syncMirrorPair(sourceId) {
  const src = $(sourceId);
  if (!src) return;
  const otherId = sourceId === "qs-mirror" ? "qs-mirror-embed" : "qs-mirror";
  const other = $(otherId);
  if (other && other.value !== src.value) other.value = src.value;
  updateMirrorInput();
}

if ($("qs-mirror")) {
  $("qs-mirror").onchange = () => syncMirrorPair("qs-mirror");
}
if ($("qs-mirror-embed")) {
  $("qs-mirror-embed").onchange = () => syncMirrorPair("qs-mirror-embed");
}
if ($("qs-mirror-custom")) {
  $("qs-mirror-custom").oninput = () => {
    if ($("qs-mirror-embed-custom")) $("qs-mirror-embed-custom").value = $("qs-mirror-custom").value;
  };
}
if ($("qs-mirror-embed-custom")) {
  $("qs-mirror-embed-custom").oninput = () => {
    if ($("qs-mirror-custom")) $("qs-mirror-custom").value = $("qs-mirror-embed-custom").value;
  };
}

function selectedMirrorEndpoint(selId = "qs-mirror") {
  const sel = $(selId) || $("qs-mirror") || $("qs-mirror-embed");
  if (!sel) return "";
  if (sel.value === "__custom__") {
    const customId = sel.id === "qs-mirror-embed" ? "qs-mirror-embed-custom" : "qs-mirror-custom";
    return ($(customId)?.value || $("qs-mirror-custom")?.value || $("qs-mirror-embed-custom")?.value || "").trim();
  }
  return (mirrorCatalog[sel.value]?.endpoint || "").trim();
}

function setInstallButtonsDisabled(disabled) {
  const canQuick = Boolean(lastModelsData?.presets?.embedding);
  const embInstalled = Boolean(lastModelsData?.embedding?.ready);
  for (const id of ["qs-btn-decision", "qs-btn-embedding", "inst-go", "install-llama"]) {
    const el = $(id);
    if (!el) continue;
    el.disabled = Boolean(disabled)
      || (id.startsWith("qs-") && !canQuick)
      || (id === "qs-btn-embedding" && embInstalled);
  }
}

function renderEngineCard(m, cfg, stData) {
  renderEngineLifecycle(stData, lastHealthData);
  const emb = m?.embedding;
  const llama = m?.llama || {};
  const chain = (cfg?.effective?.decision?.backends)
    || (stData?.backends || []).filter((b) => b.in_chain).map((b) => b.name)
    || [];
  const embReady = emb ? Boolean(emb.ready) : null;
  const configured = Boolean(chain.length || cfg?.effective?.decision?.url);
  const needsSetup = embReady !== true || !configured;

  const badge = $("engine-readiness-badge");
  if (badge) {
    badge.textContent = needsSetup ? t("需要配置", "Setup needed") : t("已配置", "Configured");
    badge.className = "pill " + (needsSetup ? "warn" : "ok");
  }
  if ($("engine-models-card")) {
    $("engine-models-card").classList.toggle("setup-urgent", needsSetup);
  }
  const embedUnconfigured = embReady !== true && !emb?.model;
  const decisionUnconfigured = !configured && !(stData?.backends || []).length;
  if ($("models-pane-embed")) $("models-pane-embed").classList.toggle("module-unconfigured", embedUnconfigured);
  if ($("models-tab-embed")) $("models-tab-embed").classList.toggle("module-unconfigured", embedUnconfigured);
  if ($("engine-decision-group")) $("engine-decision-group").classList.toggle("module-unconfigured", decisionUnconfigured);
  if ($("models-tab-decision")) $("models-tab-decision").classList.toggle("module-unconfigured", decisionUnconfigured);
  if ($("engine-embed-status") && $("engine-embed-detail")) {
    $("engine-embed-status").textContent = embReady === true
      ? t("已就绪", "Ready")
      : embReady === false ? t("未安装", "Not installed") : t("未上报", "Unknown");
    $("engine-embed-status").className = "pill " + (embReady === true ? "ok" : embReady === false ? "bad" : "");
    $("engine-embed-detail").textContent = embReady === true
      ? t("搜索时也能按意思匹配。", "Search can find matches by meaning.")
      : t("当前默认仅启用关键词检索", "Keyword search is active by default");
  }
  if ($("engine-decision-status") && $("engine-decision-detail")) {
    $("engine-decision-status").textContent = configured ? t("已配置", "Configured") : t("未配置", "Not configured");
    $("engine-decision-status").className = "pill " + (configured ? "ok" : "warn");
    $("engine-decision-detail").textContent = chain.length ? chain.join(" → ")
      : configured ? t("使用已设定的服务地址。", "Using the configured service address.")
        : t("装好本地模型或接入服务后，可自动关联记忆。", "Install a local model or connect a service to link related memories automatically.");
  }
  if ($("engine-runtime-status")) {
    const hasRuntime = Boolean(llama.build);
    $("engine-runtime-status").textContent = hasRuntime ? `llama.cpp ${llama.build}` : t("运行时未安装", "Runtime not installed");
    $("engine-runtime-status").className = "pill " + (hasRuntime ? "ok" : "");
  }
  if ($("engine-runtime-detail")) {
    $("engine-runtime-detail").textContent = llama.build
      ? `llama.cpp ${llama.build}`
      : t("可点击下方一键安装本地判别模型自动配置", "Installed automatically by Install Local Judge Model below");
  }
  if ($("engine-gguf-count")) {
    $("engine-gguf-count").textContent = `${(m?.models || []).length} GGUF`;
  }
  if ($("embed-model-title")) {
    $("embed-model-title").textContent = emb?.backend === "openai" && emb?.model
      ? emb.model
      : "Qwen3-0.6B Embedding (ONNX int8)";
  }
  if ($("embed-model-pill")) {
    $("embed-model-pill").textContent = embReady === true ? t("已就绪", "Ready") : t("未就绪", "Not ready");
    $("embed-model-pill").className = "pill " + (embReady === true ? "ok" : embReady === false ? "bad" : "");
  }
  if ($("embed-model-meta")) {
    $("embed-model-meta").textContent = embReady === true
      ? (emb?.dir || emb?.model || t("语义搜索已就绪", "Semantic search ready"))
      : (emb?.reason || t("本地语义搜索模型（约 0.6 GB，可直接运行于 CPU）。", "Local semantic search model (~0.6 GB, runs on CPU)."));
  }
  if ($("engine-summary-note")) {
    $("engine-summary-note").textContent = isEn()
      ? "Keyword search works by default. Install Qwen3-0.6B Embedding for semantic search, or install the local judge model in Edge judgments (or connect LM Studio / remote APIs)."
      : "默认已支持关键词检索；可在 Embedding 页安装 Qwen3-0.6B Embedding 开启语义搜索，在「关系判边」页安装本地判别模型或接入 LM Studio / 远程 API。";
  }
}

function renderQuickSetup(m, cfg, stData) {
  renderEngineCard(m, cfg, stData);
  const card = $("quick-setup-card");
  if (!card) return;
  const emb = m?.embedding;
  const chain = (cfg?.effective?.decision?.backends)
    || (stData?.backends || []).filter((b) => b.in_chain).map((b) => b.name)
    || [];
  const decisionUrl = cfg?.effective?.decision?.url || "";
  const embReady = emb ? Boolean(emb.ready) : null;
  const configured = Boolean(chain.length || cfg?.effective?.decision?.url);
  const needsSetup = embReady !== true || !configured;

  card.classList.toggle("setup-urgent", needsSetup);
  const badge = $("qs-badge");
  if (badge) {
    badge.textContent = needsSetup ? t("需要配置", "Setup needed") : t("已配置", "Configured");
    badge.className = "pill " + (needsSetup ? "warn" : "ok");
  }

  const embPill = $("qs-embed-status");
  const embDetail = $("qs-embed-detail");
  if (embPill && embDetail) {
    if (embReady === true) {
      embPill.textContent = t("已就绪", "Ready");
      embPill.className = "pill ok";
      embDetail.textContent = t("搜索时也能按意思匹配。", "Search can find matches by meaning.");
    } else if (embReady === false) {
      embPill.textContent = t("未就绪", "Not ready");
      embPill.className = "pill bad";
      embDetail.textContent = t("目前可以按关键词搜索。", "Keyword search is available now.");
    } else {
      embPill.textContent = t("未知", "Unknown");
      embPill.className = "pill";
      embDetail.textContent = t("当前服务没有提供搜索模型状态。", "The service did not report whether the search model is ready.");
    }
  }

  const decPill = $("qs-decision-status");
  const decDetail = $("qs-decision-detail");
  if (decPill && decDetail) {
    if (chain.length > 0) {
      decPill.textContent = isEn() ? `Configured (${chain.length})` : `已配置 (${chain.length})`;
      decPill.className = "pill ok";
      const statusMap = new Map((stData?.backends || []).map((b) => [b.name, b]));
      const summary = chain.map((n) => {
        const info = statusMap.get(n);
        if (!info) return n;
        if (info.running === true) return `${n} (${t("运行中", "running")} :${info.port ?? "?"})`;
        if (info.needs_key) return `${n} (${t("缺密钥", "key required")})`;
        return n;
      }).join(" → ");
      decDetail.textContent = `${t("链路", "Chain")}: ${summary}`;
    } else {
      decPill.textContent = configured ? t("已配置", "Configured") : t("未配置", "Not configured");
      decPill.className = configured ? "pill ok" : "pill warn";
      decDetail.textContent = decisionUrl
        ? `${t("当前使用默认单端点", "Using single default endpoint")}: ${decisionUrl}`
        : t("尚未配置记忆连边模型。", "No model has been set up for memory edge judging yet.");
    }
  }

  const legacy = $("qs-legacy");
  if (legacy) legacy.hidden = Boolean(m?.presets?.embedding);
  const legacyEmbed = $("qs-legacy-embed");
  if (legacyEmbed) legacyEmbed.hidden = Boolean(m?.presets?.embedding);
  const decPreset = firstPreset(m?.presets?.decision, "lev");
  const decModelLabel = `${decPreset?.label || "Lev"} (${decPreset?.quant || "Q4_K_M"})`;
  const decModelSize = decPreset?.size || (isEn() ? "~3.03 GB" : "约 3.03 GB");

  if ($("qs-note-decision")) {
    $("qs-note-decision").textContent = isEn()
      ? `Installs llama.cpp and ${decModelLabel} (${decModelSize}) for your hardware, then adds it to the chain.`
      : `自动按硬件安装 llama.cpp 与 ${decModelLabel}（${decModelSize}），装完加入判边链路。`;
  }
  const canQuick = Boolean(m?.presets?.embedding);
  const btnDecision = $("qs-btn-decision");
  if (btnDecision) {
    btnDecision.textContent = isEn()
      ? `Install ${decModelLabel} Judge Model`
      : `一键安装 ${decModelLabel} 判别模型`;
    btnDecision.disabled = !canQuick;
  }
  const isOpenAiEmbed = m?.embedding?.backend === "openai";
  const localEmbReady = !isOpenAiEmbed && embReady === true;
  const btnEmbed = $("qs-btn-embedding");
  if (btnEmbed) {
    btnEmbed.textContent = localEmbReady
      ? t("已安装 Qwen3-0.6B Embedding", "Qwen3-0.6B Embedding installed")
      : t("一键安装 Qwen3-0.6B Embedding", "Install Qwen3-0.6B Embedding");
    btnEmbed.disabled = !canQuick || localEmbReady;
  }

  if (!geekSeeded && decPreset) {
    geekSeeded = true;
    if (decPreset.repo && $("inst-repo").value === "ggml-org/lev-GGUF") $("inst-repo").value = decPreset.repo;
    if (decPreset.quant && $("inst-quant").value === "Q4_K_M") $("inst-quant").value = decPreset.quant;
  }
  if (onboardingOpen && activeTab === "settings") scheduleSpotlightReposition();
}

async function refreshModels() {
  const [m, j, cfg, stData] = await Promise.all([
    api("/api/models"),
    api("/api/job"),
    api("/api/config").catch(() => null),
    api("/api/status").catch(() => null),
  ]);
  lastModelsData = m;
  if (cfg !== null) lastConfigData = cfg;
  syncLanguageControls(lastConfigData);
  if (stData !== null) lastStatusData = stData;
  const effCfg = lastConfigData;
  const effStatus = lastStatusData;
  syncMirrors(m?.presets?.mirrors);
  renderQuickSetup(m, effCfg, effStatus);
  renderDreamingConfig(effCfg);
  const mb = effCfg?.effective?.recall || {};
  const recallFields = {
    "recall-user-preferences-chars": mb.user_preferences_chars ?? 3000,
    "recall-budget-tokens": mb.budget_tokens ?? 600,
    "recall-skeleton-budget": mb.skeleton_budget ?? 850,
    "recall-project-context-chars": mb.project_context_chars ?? 4000,
  };
  for (const [id, val] of Object.entries(recallFields)) {
    const el = $(id);
    if (!el) continue;
    // Keep unsaved edits: only refresh inputs still showing the last server-rendered value.
    if (recallBudgetBaseline[id] === undefined || el.value === recallBudgetBaseline[id]) {
      el.value = val;
      recallBudgetBaseline[id] = String(el.value);
    }
  }

  const llama = m.llama || {};
  $("llama-line").innerHTML = llama.build
    ? `llama.cpp <b>${esc(llama.build)}</b> · ${esc(llama.asset || "")}<br>${esc(llama.binary || "")}`
    : `<span class="sub">${esc(t("还没装 llama.cpp（可点击下方一键安装本地判别模型或高级选项按硬件自动选包）", "llama.cpp not installed yet (use Install Local Judge Model below or advanced options)"))}</span>`;

  $("model-table").querySelector("tbody").innerHTML = (m.models || []).length
    ? m.models.map((x) => `<tr><td>${esc(x.repo)}/${esc(x.file)}</td>
        <td class="num">${gb(x.size)}</td></tr>`).join("")
    : `<tr><td class="sub">${esc(t("没有已安装的本地判断模型", "No local judge models installed"))}</td></tr>`;

  renderJob(j.job);
  if (j.job?.state === "running") startJobPoll();
}

function renderJob(job) {
  if (!job) return;
  const label = isEn()
    ? ({ idle: "Idle", running: "Running", done: "Done", error: "Failed" }[job.state] || job.state)
    : ({ idle: "空闲", running: "进行中", done: "完成", error: "失败" }[job.state] || job.state);
  const stepEl = $("job-step");
  if (stepEl) {
    if (job.steps_total > 0) {
      stepEl.style.display = "";
      stepEl.textContent = isEn()
        ? `Step ${job.step || 1}/${job.steps_total}`
        : `第 ${job.step || 1}/${job.steps_total} 步`;
    } else {
      stepEl.style.display = "none";
    }
  }
  const phaseParts = [label];
  const phaseLabel = (job.state === "running" || job.state === "error") && job.phase
    ? ({ embedding: t("语义搜索模型", "Search model"), "llama.cpp": t("本地模型运行程序", "Local model runner"), decision: t("本地整理模型", "Local organizer model") }[job.phase] || job.phase) : "";
  if (phaseLabel) phaseParts.push(phaseLabel);
  if (job.error) phaseParts.push(job.error);
  $("job-phase").textContent = phaseParts.join(" · ");

  const fileEl = $("job-file");
  if (fileEl) {
    const fileLabel = job.label && job.label !== job.phase ? job.label : "";
    fileEl.style.display = fileLabel ? "" : "none";
    fileEl.textContent = fileLabel;
  }

  const pct = job.total
    ? Math.min(100, Math.round(((job.done || 0) / job.total) * 100))
    : job.state === "done"
      ? 100
      : job.state === "running" && job.steps_total > 0 && job.step
        ? Math.min(95, Math.round(((job.step - 1) / job.steps_total) * 100))
        : 0;
  $("job-bar").style.width = pct + "%";
  if ($("job-progressbar")) $("job-progressbar").setAttribute("aria-valuenow", String(pct));
  $("job-num").textContent = job.total
    ? `${mb(job.done || 0)} / ${mb(job.total)} (${pct}%)`
    : job.done
      ? mb(job.done)
      : job.elapsed
        ? job.elapsed + "s"
        : "";
  const embedPanel = $("job-panel-embed");
  if (embedPanel) {
    const showEmbed = job.state !== "idle" || Boolean(job.phase) || job.steps_total > 0;
    embedPanel.hidden = !showEmbed;
    if ($("job-step-embed")) {
      $("job-step-embed").style.display = stepEl ? stepEl.style.display : "none";
      $("job-step-embed").textContent = stepEl ? stepEl.textContent : "";
    }
    if ($("job-phase-embed")) $("job-phase-embed").textContent = $("job-phase").textContent;
    if ($("job-file-embed") && fileEl) {
      $("job-file-embed").style.display = fileEl.style.display;
      $("job-file-embed").textContent = fileEl.textContent;
    }
    if ($("job-bar-embed")) $("job-bar-embed").style.width = pct + "%";
    if ($("job-progressbar-embed")) $("job-progressbar-embed").setAttribute("aria-valuenow", String(pct));
    if ($("job-num-embed")) $("job-num-embed").textContent = $("job-num").textContent;
  }
  setInstallButtonsDisabled(job.state === "running");
}

async function refreshAfterJob() {
  await Promise.all([
    refreshModels().catch(() => {}),
    refreshHealth().catch(() => {}),
    refreshBackends().catch(() => {}),
    refreshArchive().catch(() => {}),
  ]);
}

function startJobPoll() {
  if (jobTimer) return;
  jobTimer = setInterval(async () => {
    try {
      const { job } = await api("/api/job");
      renderJob(job);
      if (job.state !== "running") {
        clearInterval(jobTimer); jobTimer = null;
        if (job.state === "done") {
          if (pendingAutoActivate) {
            const target = pendingAutoActivate;
            pendingAutoActivate = "";
            try {
              const cfg = await api("/api/config");
              const chain = [...(cfg.effective?.decision?.backends || [])];
              if (!chain.includes(target)) {
                chain.push(target);
                await api("/api/config", { decision: { backends: chain } });
              }
            } catch { /* non-fatal fallback */ }
          }
          toast(t("安装完成", "Installation complete"), "ok");
        } else if (job.state === "error") {
          pendingAutoActivate = "";
          toast(t("安装失败：", "Install failed: ") + job.error, "err");
        }
        await refreshAfterJob();
      }
    } catch { clearInterval(jobTimer); jobTimer = null; setInstallButtonsDisabled(false); }
  }, 1000);
}

async function runInstall(payload, startMsg, fallbackActivateName = "") {
  if ($("qs-mirror")?.value === "__custom__" && !selectedMirrorEndpoint()) {
    return toast(t("请输入自定义镜像 URL", "Enter a custom mirror URL"), "err");
  }
  try {
    const res = await api("/api/install", payload);
    pendingAutoActivate = !lastModelsData?.presets ? fallbackActivateName : "";
    toast(startMsg, "ok");
    renderJob(res?.job || { state: "running", phase: t("准备中", "Preparing"), done: 0, total: 0 });
    startJobPoll();
  } catch (e) { toast(e.message, "err"); }
}

if ($("qs-btn-decision")) {
  $("qs-btn-decision").onclick = () => {
    const endpoint = selectedMirrorEndpoint("qs-mirror");
    if (!lastModelsData?.presets?.embedding) return;
    const body = { mode: "decision", auto_activate: true };
    if (endpoint) body.endpoint = endpoint;
    const llamaUrl = $("inst-llama-url")?.value.trim();
    if (llamaUrl) body.llama_url = llamaUrl;
    runInstall(body, t("开始安装本地判别模型", "Starting local judge model install"));
  };
}

if ($("qs-btn-embedding")) {
  $("qs-btn-embedding").onclick = () => {
    const endpoint = selectedMirrorEndpoint("qs-mirror-embed");
    if (!lastModelsData?.presets?.embedding || lastModelsData?.embedding?.ready) return;
    const body = { mode: "embedding_only", auto_activate: false };
    if (endpoint) body.endpoint = endpoint;
    runInstall(body, t("开始安装 Qwen3-0.6B Embedding（约 0.6 GB）", "Starting Qwen3-0.6B Embedding install (~0.6 GB)"));
  };
}

$("install-llama").onclick = async () => {
  const endpoint = selectedMirrorEndpoint();
  const llama_url = ($("inst-llama-url")?.value || "").trim();
  const body = { mode: "runtime_only", runtime_only: true };
  if (llama_url) body.llama_url = llama_url;
  if (endpoint) body.endpoint = endpoint;
  runInstall(body, t("开始下载 llama.cpp", "Downloading llama.cpp"));
};

$("inst-go").onclick = async () => {
  const name = $("inst-name").value.trim() || "lev";
  const endpoint = selectedMirrorEndpoint();
  const llama_url = ($("inst-llama-url")?.value || "").trim();
  const auto_activate = $("inst-auto-activate").checked;
  const body = {
    mode: "decision",
    name,
    repo: $("inst-repo").value.trim(),
    quant: $("inst-quant").value.trim(),
    skip_llama: $("inst-skip").checked,
    auto_activate,
    force: Boolean($("inst-force")?.checked),
  };
  if (endpoint) body.endpoint = endpoint;
  if (llama_url) body.llama_url = llama_url;
  runInstall(body, t("安装任务已开始", "Installation started"), auto_activate ? name : "");
};

/* ------------------------------------------------------------------ schedule */

const fillText = (translate, text, ...args) => translate(text).replace(/\{(\d+)\}/g, (m, i) => args[+i] ?? m);
function recalText(r, tr) {
  const f = (text, ...args) => fillText(tr, text, ...args);
  return ["改变", "否定", "重复", "因为", "细化"].map((rel) => f("{0}：新增 {1}，删除 {2}", tr(rel), r.added?.[rel] ?? "—", r.removed?.[rel] ?? "—")).concat([
    f("置信度更新的边：{0}", r.confidence_updates ?? "—"), f("跳过的事件对：{0}", r.skipped ?? "—"), f("未覆盖的 Jev 边：{0}", r.uncovered_jev_edges ?? r.uncovered_edges ?? "—"), f("记录了人工删除的事件对：{0}", r.manual_deletion_pairs ?? "—"), ...(r.legacy_deletions_unknown ? [tr("旧版人工删除记录无法确认。")] : [])]).join("\n");
}
function backfillText(r, tr) {
  return fillText(tr, "历史事件 {0} 条；当前图观察到 {1} 个候选对。该观察值不是最终数量，也不是上限或下限；新边可能改变后续候选。", r.event_count ?? "—", r.observed_pairs ?? "—");
}
function progressText(p, tr) {
  const states = { idle: "尚无补算任务", pending: "等待中", running: "运行中", done: "已结束", error: "失败", completed: "已完成", stopped: "已停止", "jev-unavailable": "模型不可用", "jev-error": "模型判定失败" };
  const state = p?.result?.status || p?.state || "idle";
  return fillText(tr, "补算状态：{0}；已判 {1} 对，新增 {2} 条边", tr(states[state] || state), p?.pairs ?? 0, p?.edges ?? 0) + (p?.error ? "\n" + p.error : "");
}

let scheduleCfg = null;
let scheduleLang = {};
const st = (s) => scheduleLang[s] || s;
const SCHEDULE_ACCEPT = [
  ["margin", "全局 margin"], ["min_conf_change", "改变最低置信度"],
  ["min_conf_negate", "否定最低置信度"], ["min_conf_repeat", "重复最低置信度"],
  ["min_conf_because", "因为最低置信度"], ["min_conf_refine", "细化最低置信度"],
];
let schedulePreviews = {};
let backfillTimer = null;
let backfillGeneration = 0;
let lastBackfill = null;
const scheduleSection = $("schedule-tiers");
const marginField = $("f-margin").parentElement;
const acceptCard = document.createElement("div");
acceptCard.className = "card";
acceptCard.style.marginTop = "14px";
acceptCard.innerHTML = `<h2 data-st="关系接受条件">关系接受条件</h2><div class="grid c3" id="accept-fields"></div>
  <div class="row" style="margin-top:12px"><button class="btn primary" id="accept-save" data-st="保存接受条件"></button>
  <span class="hint" style="margin:0" data-st="保存后，从下一轮 pass 起的连边一律按这里的 margin 与最低置信度判定；已有边不动（要改历史就用下面的重校准预览）。"></span></div>`;
scheduleSection.append(acceptCard);
const recentField = document.createElement("div");
recentField.innerHTML = `<label class="ems-label" data-st="Tier2 · 同会话近期事件数"></label><input id="f-recent" class="ems-input" type="number" min="0" step="1" value="3">`;
$("f-session").parentElement.after(recentField);
const saveHint = document.createElement("p"); saveHint.className = "hint";
saveHint.setAttribute("data-st", "保存未来设置会同时保存候选数量和关系规则；历史操作不会保存未来设置。");
$("sched-save").parentElement.before(saveHint);
$("accept-fields").append(marginField);
marginField.querySelector("label").setAttribute("data-st", "全局 margin");
for (const [key, label] of SCHEDULE_ACCEPT.slice(1)) {
  const div = document.createElement("div");
  div.innerHTML = `<label class="ems-label" data-st="${esc(label)}">${esc(label)}</label><input id="f-${key}" class="ems-input" type="number" min="0" max="1" step="0.01" value="0">`;
  $("accept-fields").append(div);
}
const historyCard = document.createElement("div");
historyCard.className = "card";
historyCard.style.marginTop = "14px";
historyCard.innerHTML = `<h2 data-st="历史关系重校准">历史关系重校准</h2>
  <p class="hint" data-st="只重判已有概率的关系；无法使用的记录会跳过。预览不会修改历史。"></p>
  <p class="hint" data-st="历史概率格式有歧义，模型来源未知。部分后端输出条件概率，但不能假设其他后端相同。默认跳过条件形式；仅在确认后勾选，选择只影响条件形式的记录。"></p>
  <label class="ems-check"><input type="checkbox" id="recal-conditional" class="ems-check-input"> <span data-st="将条件形式的历史概率按条件概率处理"></span></label>
  <div class="row"><button class="btn" id="recal-preview" data-st="预览历史"></button><button class="btn" id="recal-apply" data-st="应用历史重校准" disabled></button></div><pre id="recal-result"></pre>
  <h2 data-st="历史候选补算">历史候选补算</h2>
  <p class="hint" data-st="重新选择历史候选需要 Jev 模型判定；耗时和成本不确定。预览不会启动任务。"></p>
  <div class="row"><button class="btn" id="backfill-preview" data-st="预览历史"></button><button class="btn" id="backfill-start" data-st="启动历史候选补算" disabled></button></div><pre id="backfill-result"></pre><button class="btn" id="backfill-stop" data-st="停止补算" hidden></button>
  <p class="hint" data-st="补算使用已保存的关系阈值，不使用未保存的阈值编辑；候选参数使用当前表单。"></p>
  <div id="backfill-progress-label" class="hint" data-st="任务进度（服务状态）" hidden></div><pre id="backfill-progress"></pre>`;
scheduleSection.append(historyCard);
$("sched-save").setAttribute("data-st", "仅保存未来设置");
$("sched-reset").setAttribute("data-st", "恢复调度默认值");
scheduleSection.querySelectorAll("h2")[0].setAttribute("data-st", "预设（每轮问多少对）");
const tierCardEl = $("f-heads") ? $("f-heads").closest(".card, .ems-card, section, div") : null;
const tierHeading = tierCardEl && tierCardEl.parentElement ? tierCardEl.parentElement.querySelector("h2") : null;
if (tierHeading && tierHeading !== scheduleSection.querySelectorAll("h2")[0]) {
  tierHeading.setAttribute("data-st", "候选选择与成本");
}
scheduleSection.querySelectorAll("[data-preset]").forEach((el) => el.setAttribute("data-st", el.textContent));
for (const id of ["f-heads", "f-cos", "f-session", "f-lessons", "f-skeleton", "f-cross", "f-crosscos", "f-poll"]) {
  const label = $(id).parentElement.querySelector("label");
  label.setAttribute("data-st", label.textContent);
}
const tierHint = scheduleSection.querySelector(".hint");
tierHint.setAttribute("data-st", tierHint.textContent.trim());
function translateSchedule() {
  scheduleSection.querySelectorAll("[data-st]").forEach((el) => { el.textContent = st(el.dataset.st); });
  updateCost();
  if (lastBackfill) renderBackfill(lastBackfill);
}
translateSchedule();

function invalidateSchedulePreviews() {
  schedulePreviews = {};
  $("recal-apply").disabled = true; $("backfill-start").disabled = true;
  $("recal-result").textContent = ""; $("backfill-result").textContent = "";
}
const scheduleInputs = () => {
  const seen = new Set(scheduleSection.querySelectorAll("input"));
  for (const id of ["f-heads", "f-cos", "f-margin", "f-session", "f-recent", "f-lessons", "f-skeleton", "f-cross", "f-crosscos", "f-poll"]) {
    const el = $(id);
    if (el) seen.add(el);
  }
  return [...seen];
};
scheduleInputs().forEach((el) => el.addEventListener("input", invalidateSchedulePreviews));

const PRESETS = {
  light: { heads_vec_top_k: 5, session_heads_top_k: 3, unclosed_lessons: 1,
           decision_skeleton: 3, cross_top_k: 1 },
  normal: { heads_vec_top_k: 10, session_heads_top_k: 10, unclosed_lessons: 2,
            decision_skeleton: 5, cross_top_k: 3 },
  deep: { heads_vec_top_k: 20, session_heads_top_k: 15, unclosed_lessons: 3,
          decision_skeleton: 8, cross_top_k: 5 },
};

async function refreshSchedule() {
  scheduleCfg = await api("/api/config");
  lastConfigData = scheduleCfg;
  syncLanguageControls(lastConfigData);
  const e = scheduleCfg.effective?.edges || {};
  $("f-heads").value = e.heads_vec_top_k ?? 10;
  $("f-cos").value = e.heads_cos_min ?? 0.35;
  $("f-margin").value = e.margin ?? 0.15;
  for (const [key] of SCHEDULE_ACCEPT.slice(1)) $("f-" + key).value = e[key] ?? 0;
  $("f-session").value = e.session_heads_top_k ?? 10;
  $("f-recent").value = e.session_recent ?? 3;
  $("f-lessons").value = e.unclosed_lessons ?? 2;
  $("f-skeleton").value = e.decision_skeleton ?? 5;
  $("f-cross").value = e.cross_top_k ?? 3;
  $("f-crosscos").value = e.cross_cos_min ?? 0.7;
  $("f-poll").value = e.poll_seconds ?? 60;
  $("f-schedule").value = e.schedule ?? "interval";
  $("f-schedule-at").value = e.schedule_at ?? "03:30";
  $("f-schedule-weekday").value = String(e.schedule_weekday ?? 0);
  $("sched-file").textContent = scheduleCfg.file || t("（无配置文件）", "(no config file)");
  updateCost();
  const st = await api("/api/status").catch(() => null);
  if (st) {
    lastStatusData = st;
    paintPause(Boolean(st.paused));
  }
  if ($("settings-schedule-status")) {
    const mode = ({
      immediate: t("新事件到达立即执行", "immediate on new events"),
      interval: t(`每 ${e.poll_seconds ?? 60} 秒检查`, `check every ${e.poll_seconds ?? 60}s`),
      daily: t(`每天 ${e.schedule_at ?? "03:30"}`, `daily ${e.schedule_at ?? "03:30"}`),
      weekly: t(`每周第 ${Number(e.schedule_weekday ?? 0) + 1} 天 ${e.schedule_at ?? "03:30"}`, `weekly day ${Number(e.schedule_weekday ?? 0) + 1} ${e.schedule_at ?? "03:30"}`),
      off: t("关闭自动运行（只用按钮）", "auto run off (buttons only)"),
    })[e.schedule || "interval"] || String(e.schedule);
    $("settings-schedule-status").textContent = t(`自动运行：${mode}`, `Auto: ${mode}`);
  }
  await refreshBackfillStatus();
}

function updateCost() {
  $("cost").textContent = st("候选来源会去重，实际数量未知；每对 8 秒仅供参考，当前生效模型速度未知。");
}

["f-heads", "f-session", "f-lessons", "f-skeleton", "f-cross"].forEach((id) => {
  $(id).oninput = updateCost;
});

document.querySelectorAll("button[data-preset]").forEach((b) => {
  b.onclick = () => {
    const p = PRESETS[b.dataset.preset];
    $("f-heads").value = p.heads_vec_top_k;
    $("f-session").value = p.session_heads_top_k;
    $("f-lessons").value = p.unclosed_lessons;
    $("f-skeleton").value = p.decision_skeleton;
    $("f-cross").value = p.cross_top_k;
    invalidateSchedulePreviews();
    updateCost();
    toast(t("已填入预设，点保存才会写盘", "Preset filled; save to persist"));
  };
});

function scheduleKeys() { return ["heads_vec_top_k", "heads_cos_min", "margin", "session_heads_top_k", "session_recent", "unclosed_lessons", "decision_skeleton", "cross_top_k", "cross_cos_min", "poll_seconds", "schedule", "schedule_at", "schedule_weekday", ...SCHEDULE_ACCEPT.slice(1).map(([key]) => key)]; }
function scheduleEdges() {
  const edges = {
    heads_vec_top_k: +$("f-heads").value,
    heads_cos_min: +$("f-cos").value,
    margin: +$("f-margin").value,
    session_heads_top_k: +$("f-session").value,
    session_recent: +$("f-recent").value,
    unclosed_lessons: +$("f-lessons").value,
    decision_skeleton: +$("f-skeleton").value,
    cross_top_k: +$("f-cross").value,
    cross_cos_min: +$("f-crosscos").value,
    poll_seconds: +$("f-poll").value,
    schedule: $("f-schedule").value,
    schedule_at: $("f-schedule-at").value || "03:30",
    schedule_weekday: +$("f-schedule-weekday").value,
  };
  for (const [key] of SCHEDULE_ACCEPT.slice(1)) edges[key] = +$("f-" + key).value;
  if (scheduleInputs().filter((input) => input.type === "number").some((input) => input.value.trim() === "" || !input.validity.valid))
    throw new Error(st("请输入有效数值（置信度与 margin 为 0–1）"));
  return edges;
}

$("sched-save").onclick = async () => {
  try {
    const edges = scheduleEdges();
    await api("/api/config", { edges });
    invalidateSchedulePreviews();
    toast(st("已保存；下一轮 pass 用新值"), "ok");
    refreshSchedule();
  } catch (e) { toast(e.message, "err"); }
};

$("accept-save").onclick = async () => {
  try {
    const edges = acceptanceEdges(scheduleEdges());
    await api("/api/config", { edges });
    invalidateSchedulePreviews();
    toast(st("接受条件已保存：之后的连边按该标准判定"), "ok");
    refreshSchedule();
  } catch (e) { toast(e.message, "err"); }
};

$("sched-reset").onclick = async () => {
  if (!confirm(st("仅清除调度字段的覆盖？"))) return;
  try {
    if (!(scheduleCfg?.overrides || {}).edges) { invalidateSchedulePreviews(); await refreshSchedule(); return; }
    const edges = Object.fromEntries(scheduleKeys().map((key) => [key, null]));
    await api("/api/config", { edges });
    invalidateSchedulePreviews();
    toast(t("已恢复默认", "Defaults restored"), "ok");
    refreshSchedule();
  } catch (e) { toast(e.message, "err"); }
};

function renderBackfill(p) {
  lastBackfill = p;
  $("backfill-progress-label").hidden = false;
  $("backfill-progress").textContent = progressText(p, st);
  $("backfill-stop").hidden = !["running", "pending"].includes(p?.state);
}
async function refreshBackfillStatus() {
  clearTimeout(backfillTimer); backfillTimer = null;
  const generation = ++backfillGeneration;
  try {
    const status = await api("/api/status");
    if (generation !== backfillGeneration || !scheduleVisible()) return;
    renderBackfill(status.backfill);
    if (["running", "pending"].includes(status.backfill?.state)) backfillTimer = setTimeout(refreshBackfillStatus, 5000);
  } catch (e) { if (scheduleVisible()) toast(e.message, "err"); }
}

function scheduleVisible() {
  return activeTab === "settings" && (settingsSubTab === "maintenance" || settingsSubTab === "schedule");
}

const candidateEdges = (edges) => Object.fromEntries(Object.entries(edges).filter(([key]) => !SCHEDULE_ACCEPT.some(([name]) => name === key) && !["poll_seconds", "schedule", "schedule_at", "schedule_weekday"].includes(key)));
const acceptanceEdges = (edges) => Object.fromEntries(SCHEDULE_ACCEPT.map(([key]) => [key, edges[key]]));
async function schedulePreview(kind) {
  const id = kind === "recalibrate" ? "recal" : "backfill";
  const button = $(id + "-preview"); button.disabled = true;
  delete schedulePreviews[kind];
  $(kind === "recalibrate" ? "recal-apply" : "backfill-start").disabled = true;
  try {
    const values = scheduleEdges();
    const edges = kind === "recalibrate" ? acceptanceEdges(values) : candidateEdges(values);
    const path = kind === "recalibrate" ? "/api/recalibrate/preview" : "/api/backfill/preview";
    const historical_scale = kind === "recalibrate" && $("recal-conditional").checked ? "conditional" : null;
    const result = await api(path, kind === "recalibrate" ? { edges, historical_scale } : { edges });
    if (!result.token) throw new Error(st("预览未返回令牌，无法应用"));
    const current = scheduleEdges();
    if (JSON.stringify(edges) !== JSON.stringify(kind === "recalibrate" ? acceptanceEdges(current) : candidateEdges(current))) throw new Error(st("参数已改变，请重新预览"));
    if (kind === "recalibrate" && historical_scale !== ($("recal-conditional").checked ? "conditional" : null)) throw new Error(st("参数已改变，请重新预览"));
    schedulePreviews[kind] = { edges, result, historical_scale };
    $(id + "-result").textContent = kind === "recalibrate" ? recalText(result, st) : backfillText(result, st);
    $(kind === "recalibrate" ? "recal-apply" : "backfill-start").disabled = false;
  } catch (e) { toast(e.message, "err"); } finally { button.disabled = false; }
}
async function scheduleApply(kind) {
  const p = schedulePreviews[kind]; if (!p || !confirm(st("确认应用历史操作？此操作不会保存未来设置。"))) return;
  const button = $(kind === "recalibrate" ? "recal-apply" : "backfill-start"); button.disabled = true;
  try {
    const current = scheduleEdges();
    if (JSON.stringify(p.edges) !== JSON.stringify(kind === "recalibrate" ? acceptanceEdges(current) : candidateEdges(current))) throw new Error(st("参数已改变，请重新预览"));
    if (kind === "recalibrate" && p.historical_scale !== ($("recal-conditional").checked ? "conditional" : null)) throw new Error(st("参数已改变，请重新预览"));
    const path = kind === "recalibrate" ? "/api/recalibrate/apply" : "/api/backfill/start";
    const result = await api(path, kind === "recalibrate" ? { edges: p.edges, token: p.result.token, historical_scale: p.historical_scale } : { edges: p.edges, token: p.result.token });
    delete schedulePreviews[kind];
    toast(st("请求已提交"), "ok");
    if (kind === "backfill") { renderBackfill(result.backfill); await refreshBackfillStatus(); }
    else $("recal-result").textContent = recalText(result, st);
  } catch (e) { toast(e.message, "err"); }
  finally { button.disabled = !schedulePreviews[kind]; }
}
$("recal-preview").onclick = () => schedulePreview("recalibrate");
$("recal-apply").onclick = () => scheduleApply("recalibrate");
$("backfill-preview").onclick = () => schedulePreview("backfill");
$("backfill-start").onclick = () => scheduleApply("backfill");
$("backfill-stop").onclick = async () => { try { await api("/api/stop", {}); toast(st("已请求停止：本轮做完手上这一对就停"), "ok"); await refreshBackfillStatus(); } catch (e) { toast(e.message, "err"); } };

/* ------------------------------------------------------------------ logs */

async function refreshLogs() {
  const { logs } = await api("/api/logs");
  const body = logs.map((l) => {
    const lv = String(l?.level || "");
    const name = String(l?.name || "");
    return `<span class="lv-${esc(lv)}">${when(l?.ts)} ${esc(lv.slice(0, 1))} ${esc(name.split(".").pop() || "")}  ${esc(l?.message ?? "")}</span>`;
  }).join("\n");
  const pre = $("log-body");
  const nextHtml = body || `<span class="sub">${esc(t("（还没有日志）", "(no logs yet)"))}</span>`;
  const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 40;
  const sel = window.getSelection?.();
  const hasSelection = Boolean(sel && !sel.isCollapsed && sel.rangeCount > 0 && (pre.contains(sel.anchorNode) || pre.contains(sel.focusNode)));
  if (pre.dataset.lastHtml === nextHtml || hasSelection) return;
  pre.innerHTML = nextHtml;
  pre.dataset.lastHtml = nextHtml;
  if (atBottom) pre.scrollTop = pre.scrollHeight;
}

$("log-refresh").onclick = () => refreshLogs().catch((e) => toast(e.message, "err"));

if ($("run-once")) {
  $("run-once").onclick = async () => {
    const btn = $("run-once");
    const msg = $("run-once-msg");
    btn.disabled = true;
    if (msg) msg.textContent = t("已提交，正在处理…", "Submitted; working…");
    try {
      const r = await api("/api/run-once", {});
      if (msg) msg.textContent = r?.skipped ? t(`已跳过：${r.skipped}`, `Skipped: ${r.skipped}`) : t("已触发一轮处理", "Pass triggered");
      toast(t("已触发一轮处理", "Pass triggered"), "ok");
      setTimeout(() => {
        refreshHealth();
        if (activeTab === "archive") refreshArchive().catch(() => {});
        if (activeTab === "settings") refreshSettings();
      }, 2500);
    } catch (e) {
      if (msg) msg.textContent = String(e.message || e);
      toast(String(e.message || e), "err");
    } finally {
      btn.disabled = false;
    }
  };
}

if ($("memory-budget-save-btn")) {
  $("memory-budget-save-btn").onclick = async () => {
    const btn = $("memory-budget-save-btn");
    const msg = $("memory-budget-msg");
    const parseBudget = (id, min) => {
      const raw = String($(id)?.value ?? "").trim();
      if (!raw) throw new Error(t("记忆预算必须填写有效数字", "Memory budget fields must be valid numbers"));
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error(t("记忆预算必须填写有效数字", "Memory budget fields must be valid numbers"));
      return Math.max(min, Math.round(parsed));
    };
    let recall;
    try {
      recall = {
        user_preferences_chars: parseBudget("recall-user-preferences-chars", 1),
        budget_tokens: parseBudget("recall-budget-tokens", 100),
        skeleton_budget: parseBudget("recall-skeleton-budget", 100),
        project_context_chars: parseBudget("recall-project-context-chars", 1),
      };
    } catch (e) {
      if (msg) msg.textContent = String(e.message || e);
      toast(String(e.message || e), "err");
      return;
    }
    btn.disabled = true;
    liquidState(btn, "busy");
    if (msg) msg.textContent = t("保存中…", "Saving…");
    try {
      const saved = await api("/api/config", { recall });
      lastConfigData = saved;
      const savedRecall = {
        "recall-user-preferences-chars": saved.effective?.recall?.user_preferences_chars,
        "recall-budget-tokens": saved.effective?.recall?.budget_tokens,
        "recall-skeleton-budget": saved.effective?.recall?.skeleton_budget,
        "recall-project-context-chars": saved.effective?.recall?.project_context_chars,
      };
      for (const [id, val] of Object.entries(savedRecall)) {
        if (!$(id)) continue;
        $(id).value = val ?? "";
        recallBudgetBaseline[id] = String($(id).value);
      }
      if (msg) msg.textContent = t("已保存并生效", "Saved and applied");
      liquidState(btn, "done", t("已保存", "Saved"));
      toast(t("记忆预算已保存", "Memory budget saved"), "ok");
    } catch (e) {
      liquidState(btn, "");
      if (msg) msg.textContent = String(e.message || e);
      toast(String(e.message || e), "err");
    } finally {
      btn.disabled = false;
    }
  };
}

/* ------------------------------------------------------------------ language sync */

function applyLanguage(nextLang) {
  uiLang = nextLang === "en" ? "en" : "zh";
  document.documentElement.lang = uiLang === "en" ? "en" : "zh-CN";
  if ($("lang-toggle")) $("lang-toggle").textContent = uiLang === "en" ? "中文" : "EN";

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    el.textContent = uiLang === "en" ? (UI_EN[key] || key) : key;
  });

  if ($("llama-hint")) {
    $("llama-hint").textContent = t(
      "按本机硬件自动选包，路径记在本地运行时配置中。",
      "Automatically picks the runtime build for this machine's hardware."
    );
  }
  if ($("onboarding-dialog")) {
    $("onboarding-dialog").setAttribute("aria-label", t("eventmem 使用指南", "eventmem guide"));
  }
  if (document.querySelector("#restart-modal .modal")) {
    document.querySelector("#restart-modal .modal").setAttribute("aria-label", t("重启服务", "Restart service"));
  }
  if (document.querySelector("#shutdown-modal .modal")) {
    document.querySelector("#shutdown-modal .modal").setAttribute("aria-label", t("停止服务", "Stop service"));
  }
  if ($("onboarding-close")) $("onboarding-close").setAttribute("aria-label", t("关闭", "Close"));
  if ($("dream-launch-close")) $("dream-launch-close").setAttribute("aria-label", t("关闭", "Close"));
  if ($("dream-providers-close")) $("dream-providers-close").setAttribute("aria-label", t("关闭", "Close"));
  if ($("dream-launch-dialog")) $("dream-launch-dialog").setAttribute("aria-label", t("开始深度整理", "Start deep organize"));
  if ($("dream-providers-dialog")) $("dream-providers-dialog").setAttribute("aria-label", t("管理模型与端点", "Manage models & endpoints"));
  if ($("onboarding-skip")) $("onboarding-skip").textContent = t("跳过", "Skip");
  if ($("onboarding-prev")) $("onboarding-prev").textContent = t("上一步", "Back");
  if ($("onboarding-next")) $("onboarding-next").textContent = t("下一步", "Next");
  if ($("onboarding-settings")) $("onboarding-settings").textContent = t("去配置模型", "Configure models");
  if ($("onboarding-finish")) $("onboarding-finish").textContent = t("开始使用", "Get started");
  if ($("onboarding-group") && onboardingOpen) {
    const spec = ONBOARDING_STEPS[onboardingStep];
    if (spec) $("onboarding-group").textContent = spec.group === "concept" ? t("原理", "How it works") : t("界面", "Console");
  }
  const en = uiLang === "en";
  const ph = (id, zh, enText) => { if ($(id)) $(id).placeholder = en ? enText : zh; };
  ph("graph-search-input", "搜索记忆或输入 #12", "Search memories or enter #12");
  ph("dreaming-model", "例如 qwen2.5-7b-instruct", "e.g. qwen2.5-7b-instruct");
  ph("dreaming-effort-custom", "例如 minimal", "e.g. minimal");
  ph("dreaming-deep-effort-custom", "例如 minimal", "e.g. minimal");
  ph("dream-cfg-effort-custom", "例如 minimal", "e.g. minimal");
  ph("dreaming-custom-prompt", "可选：追加到梦境整理各阶段系统提示后的补充说明", "Optional: appended after the system prompt in every Dreaming stage");
  ph("dream-cfg-prompt", "例如：重点关注项目决策与未闭环教训", "e.g. focus on project decisions and open lessons");
  ph("provider-name", "例如：本地 LM Studio", "e.g. Local LM Studio");
  ph("provider-api-key", "留空保留已保存密钥", "Leave blank to keep the saved key");
  ph("provider-api-key-env", "例如 DREAMING_API_KEY", "e.g. DREAMING_API_KEY");
  ph("provider-model-input", "手动输入模型名后回车或点击添加", "Type a model name, then press Enter or click Add");
  ph("tpl-name", "例如 lmstudio / startlux / typesafe", "e.g. lmstudio / startlux / typesafe");
  ph("tpl-model", "例如 lev / jev-latest", "e.g. lev / jev-latest");
  ph("tpl-key-env", "例如 TYPESAFE_API_KEY / OPENAI_API_KEY", "e.g. TYPESAFE_API_KEY / OPENAI_API_KEY");
  if ($("dream-claims-project")) $("dream-claims-project").setAttribute("aria-label", t("按项目筛选", "Filter by project"));
  if ($("dream-claims-filter")) $("dream-claims-filter").setAttribute("aria-label", t("筛选状态", "Filter by status"));
  if ($("graph-inspector")) $("graph-inspector").setAttribute("aria-label", t("节点与关系详情", "Node and relation details"));
  if ($("health") && !$("health").classList.contains("ok")) {
    $("health").textContent = $("health").classList.contains("bad")
      ? t("daemon 不可达", "Service unreachable")
      : t("连接中…", "Connecting…");
  }

  paintPause($("pause-toggle")?.dataset.paused === "1");
  syncModelsPanelChrome();
  syncMirrors(lastModelsData?.presets?.mirrors);
  syncExternalTemplates(lastModelsData?.presets?.external_templates);
  renderQuickSetup(lastModelsData, lastConfigData, lastStatusData);
  renderEngineLifecycle(lastStatusData, lastHealthData);
  renderChain();
  renderArchive();
  renderDreamPanel();
  renderDreamingOps();
  renderDreamingConfig(lastConfigData);
  if ($("dream-error") && $("dream-error").style.display !== "none") {
    if ($("dream-error-text")) $("dream-error-text").textContent = dreamUnavailable ? dreamMissingMessage() : (dreamLastError || t("梦境数据加载失败，请重试。", "Failed to load Dreaming data; please retry."));
  }
  if ($("engine-dreaming-badge")) renderDreamingConfig(lastConfigData);
  renderGraphControls();
  updateGraphResults();
  syncLanguageControls(lastConfigData);
  positionNavPill(false);
  if (activeTab === "graph") drawGraph();
  if (onboardingOpen) renderOnboardingStep();
}

function normalizeLang(value) {
  const v = String(value || "").trim().toLowerCase();
  if (v.startsWith("en")) return "en";
  if (v.startsWith("zh")) return "zh";
  return "";
}

function syncLanguageControls(cfg) {
  const effPrompt = normalizeLang(cfg?.effective?.language) || normalizeLang(promptLang) || "zh";
  const writable = cfg ? cfg.writable !== false : true;
  document.querySelectorAll("[data-ui-lang]").forEach((b) => {
    b.classList.toggle("on", b.dataset.uiLang === uiLang);
    b.disabled = !writable;
  });
  document.querySelectorAll("[data-prompt-lang]").forEach((b) => {
    b.classList.toggle("on", b.dataset.promptLang === effPrompt);
    b.disabled = !writable;
  });
}

async function saveUiLanguage(next) {
  manualLangOverride = true;
  applyLanguage(next);
  if (lastConfigData && lastConfigData.writable === false) return;
  try {
    const saved = await api("/api/config", { ui_language: next });
    lastConfigData = saved;
    syncLanguageControls(saved);
    toast(t("面板语言已更新", "Panel language updated"));
  } catch (e) {
    toast(e.message || String(e), "err");
  }
}

async function savePromptLanguage(next) {
  if (lastConfigData && lastConfigData.writable === false) return;
  try {
    const saved = await api("/api/config", { language: next });
    lastConfigData = saved;
    promptLang = next;
    syncLanguageControls(saved);
    toast(t("提示词语言已更新", "Prompt language updated"));
  } catch (e) {
    toast(e.message || String(e), "err");
  }
}

document.querySelectorAll("[data-ui-lang]").forEach((b) => {
  b.onclick = () => { saveUiLanguage(b.dataset.uiLang); refresh(activeTab); };
});
document.querySelectorAll("[data-prompt-lang]").forEach((b) => {
  b.onclick = () => { savePromptLanguage(b.dataset.promptLang); };
});

if ($("lang-toggle")) {
  $("lang-toggle").onclick = () => {
    saveUiLanguage(isEn() ? "zh" : "en");
    refresh(activeTab);
  };
}

api("/api/i18n").then((r) => {
  scheduleLang = r.map || {};
  translateSchedule();
  promptLang = normalizeLang(r.prompt_language) || promptLang;
  if (!manualLangOverride) {
    const lang = String(r.ui_language || r.lang || "").toLowerCase();
    const detected = (lang.startsWith("en") || scheduleLang["跑一轮"] === "Run a pass") ? "en" : "zh";
    if (detected !== uiLang) applyLanguage(detected);
  }
  syncLanguageControls(lastConfigData);
}).catch(() => {});

/* ------------------------------------------------------------------ spotlight onboarding */

const ONBOARDING_KEY = "eventmem.onboarding.v1";

function onboardingSvg(id, en) {
  const L = (zh, enText) => (en ? enText : zh);
  const wrap = (inner) =>
    `<div class="onboarding-art" data-onboarding-art="${id}"><svg viewBox="0 0 420 190" class="onboarding-svg" role="img" aria-hidden="true">${inner}</svg></div>`;
  switch (id) {
    case "write":
      return wrap(`<g class="onb-pop" style="--d:0ms">
          <rect x="18" y="24" width="148" height="142" rx="12" class="onb-card"/>
          <rect x="22" y="28" width="32" height="134" rx="8" class="onb-row"/>
          <circle cx="38" cy="42" r="4" fill="var(--accent)" opacity="0.75"/>
          <line x1="29" y1="58" x2="47" y2="58" class="onb-skel"/>
          <line x1="29" y1="70" x2="43" y2="70" class="onb-skel"/>
          <line x1="29" y1="82" x2="46" y2="82" class="onb-skel"/>
          <rect x="84" y="42" width="72" height="26" rx="8" class="onb-card-accent"/>
          <line x1="93" y1="52" x2="144" y2="52" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>
          <line x1="93" y1="60" x2="128" y2="60" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
          <rect x="62" y="78" width="90" height="44" rx="8" class="onb-row"/>
          <line x1="71" y1="90" x2="140" y2="90" class="onb-skel"/>
          <line x1="71" y1="101" x2="130" y2="101" stroke="#c9a6ff" stroke-width="2.2" stroke-linecap="round" opacity="0.75"/>
          <line x1="71" y1="112" x2="114" y2="112" class="onb-skel"/>
          <rect x="62" y="132" width="94" height="24" rx="12" class="onb-row"/>
          <line x1="74" y1="144" x2="124" y2="144" class="onb-skel"/>
          <circle cx="145" cy="144" r="6.5" fill="var(--accent)"/>
          <path d="M142.5,144 h5 M145,141.5 l2.5,2.5 l-2.5,2.5" fill="none" stroke="#0c0e12" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></g>
        <path d="M158,55 C186,55 190,55 214,55" pathLength="100" class="onb-arrow onb-draw" style="--d:140ms"/>
        <path d="M211,51 L219,55 L211,59 Z" fill="var(--accent)" class="onb-tip" style="--d:360ms"/>
        <path d="M154,100 C184,100 186,133 214,133" pathLength="100" class="onb-arrow-lav onb-draw" style="--d:200ms"/>
        <path d="M211,129 L219,133 L211,137 Z" fill="#c9a6ff" class="onb-tip" style="--d:420ms"/>
        <g class="onb-pop" style="--d:260ms"><rect x="222" y="26" width="166" height="58" rx="11" class="onb-card"/>
          <rect x="236" y="39" width="72" height="18" rx="9" class="onb-pill-accent"/>
          <text x="272" y="49" text-anchor="middle" dominant-baseline="middle" class="onb-mono-accent">user_cue</text>
          <text x="238" y="72" class="onb-label">${L("用户问了什么", "What you asked")}</text></g>
        <g class="onb-pop" style="--d:320ms"><rect x="222" y="104" width="166" height="58" rx="11" class="onb-card"/>
          <rect x="236" y="117" width="46" height="18" rx="9" class="onb-pill-lav"/>
          <text x="259" y="127" text-anchor="middle" dominant-baseline="middle" class="onb-mono-lav">text</text>
          <text x="238" y="150" class="onb-label">${L("模型做了什么", "What the model did")}</text></g>`);
    case "embedding":
      return wrap(`<g class="onb-pop" style="--d:0ms"><g transform="translate(148,8)">
          <rect x="0" y="0" width="124" height="32" rx="16" class="onb-card"/>
          <line x1="18" y1="11" x2="30" y2="16" class="onb-line"/>
          <line x1="18" y1="21" x2="30" y2="16" class="onb-line"/>
          <circle cx="18" cy="11" r="3.2" fill="var(--accent)"/>
          <circle cx="18" cy="21" r="3.2" fill="var(--accent)"/>
          <circle cx="30" cy="16" r="3.6" fill="#c9a6ff"/>
          <text x="44" y="17" dominant-baseline="middle" class="onb-title">Embedding</text></g></g>
        <g class="onb-axes onb-pop" style="--d:60ms">
          <line x1="204" y1="126" x2="204" y2="64"/>
          <line x1="204" y1="126" x2="318" y2="154"/>
          <line x1="204" y1="126" x2="102" y2="166"/>
          <text x="204" y="56" text-anchor="middle" class="onb-axis-label">Z</text>
          <text x="326" y="157" class="onb-axis-label">X</text>
          <text x="92" y="170" class="onb-axis-label">Y</text></g>
        <circle cx="204" cy="126" r="3.5" class="onb-origin onb-pop" style="--d:80ms"/>
        <path d="M274,81 Q289,90 286,102" fill="none" stroke="#e8c55a" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.75" class="onb-tip" style="--d:420ms"/>
        <line x1="204" y1="126" x2="274" y2="76" pathLength="100" stroke="#ef6b73" stroke-width="2.6" stroke-linecap="round" class="onb-draw" style="--d:140ms"/>
        <path d="M279,72.5 L269.8,74.2 L274.2,80.4 Z" fill="#ef6b73" class="onb-tip" style="--d:340ms"/>
        <text x="290" y="74" dominant-baseline="middle" fill="#ef6b73" class="onb-vec-label onb-tip" style="--d:340ms">${L("苹果", "Apple")}</text>
        <line x1="204" y1="126" x2="286" y2="100" pathLength="100" stroke="#e8c55a" stroke-width="2.6" stroke-linecap="round" class="onb-draw" style="--d:210ms"/>
        <path d="M291,98.4 L282.2,97.2 L284.4,104.5 Z" fill="#e8c55a" class="onb-tip" style="--d:400ms"/>
        <text x="304" y="101" dominant-baseline="middle" fill="#e8c55a" class="onb-vec-label onb-tip" style="--d:400ms">${L("香蕉", "Banana")}</text>
        <line x1="204" y1="126" x2="124" y2="158" pathLength="100" class="onb-dark-halo onb-draw" style="--d:280ms"/>
        <line x1="204" y1="126" x2="124" y2="158" pathLength="100" stroke="var(--onb-dark-vec)" stroke-width="2.6" stroke-linecap="round" class="onb-draw" style="--d:280ms"/>
        <path d="M119,160 L128.4,160.3 L125.5,153.2 Z" fill="var(--onb-dark-vec)" class="onb-tip" style="--d:460ms"/>
        <text x="80" y="146" text-anchor="middle" class="onb-vec-dark onb-tip" style="--d:460ms">${L("论文", "Paper")}</text>`);
    case "decision":
      return wrap(`<g class="onb-pop" style="--d:0ms"><g transform="translate(132,12)">
          <rect x="0" y="0" width="156" height="42" rx="21" class="onb-card"/>
          <g transform="translate(32,21)" class="onb-graph-mini">
            <line x1="-15" y1="-7" x2="0" y2="-11"/><line x1="0" y1="-11" x2="15" y2="-6"/>
            <line x1="-15" y1="-7" x2="-9" y2="9"/><line x1="-9" y1="9" x2="9" y2="9"/>
            <line x1="9" y1="9" x2="15" y2="-6"/><line x1="-15" y1="-7" x2="0" y2="0"/>
            <line x1="15" y1="-6" x2="0" y2="0"/><line x1="0" y1="-11" x2="0" y2="0"/>
            <line x1="-9" y1="9" x2="0" y2="0"/><line x1="9" y1="9" x2="0" y2="0"/>
            <circle cx="-15" cy="-7" r="2.4" fill="#6aa9ff"/><circle cx="0" cy="-11" r="2.4" fill="#c9a6ff"/>
            <circle cx="15" cy="-6" r="2.4" fill="#63d19a"/><circle cx="-9" cy="9" r="2.4" fill="#f0b46c"/>
            <circle cx="9" cy="9" r="2.4" fill="#6aa9ff"/><circle cx="0" cy="0" r="3.6" fill="#c9a6ff"/></g>
          <text x="64" y="22" dominant-baseline="middle" class="onb-title">Decision</text></g></g>
        <g class="onb-pop" style="--d:90ms"><rect x="20" y="102" width="146" height="58" rx="11" class="onb-card"/>
          <text x="93" y="132" text-anchor="middle" dominant-baseline="middle" class="onb-card-text">${L("周三下午开组会", "Team sync on Wed PM")}</text></g>
        <g class="onb-pop" style="--d:320ms"><rect x="254" y="102" width="146" height="58" rx="11" class="onb-card-lav"/>
          <text x="327" y="132" text-anchor="middle" dominant-baseline="middle" class="onb-card-text">${L("组会改到周五上午", "Moved sync to Fri AM")}</text></g>
        <line x1="170" y1="131" x2="242" y2="131" pathLength="100" stroke="#c9a6ff" stroke-width="2.6" stroke-linecap="round" class="onb-draw" style="--d:180ms"/>
        <path d="M240,126.5 L249,131 L240,135.5 Z" fill="#c9a6ff" class="onb-tip" style="--d:390ms"/>
        <g class="onb-pop" style="--d:260ms"><rect x="186" y="106" width="48" height="19" rx="9.5" fill="rgba(201,166,255,0.2)" stroke="#c9a6ff" stroke-width="1.1"/>
          <text x="210" y="116" text-anchor="middle" dominant-baseline="middle" fill="#c9a6ff" class="onb-badge-lav">${L("变更", "Change")}</text></g>`);
    case "cpu":
      return wrap(`<g class="onb-pop" style="--d:0ms"><rect x="26" y="44" width="126" height="46" rx="12" class="onb-card"/>
          <g transform="translate(44,57)">
            <rect x="2" y="2" width="16" height="16" rx="3" class="onb-icon-stroke"/>
            <rect x="6" y="6" width="8" height="8" rx="1.5" fill="var(--accent)" opacity="0.75"/>
            <line x1="6" y1="-1" x2="6" y2="2" class="onb-icon-stroke"/><line x1="14" y1="-1" x2="14" y2="2" class="onb-icon-stroke"/>
            <line x1="6" y1="18" x2="6" y2="21" class="onb-icon-stroke"/><line x1="14" y1="18" x2="14" y2="21" class="onb-icon-stroke"/>
            <line x1="-1" y1="6" x2="2" y2="6" class="onb-icon-stroke"/><line x1="-1" y1="14" x2="2" y2="14" class="onb-icon-stroke"/>
            <line x1="18" y1="6" x2="21" y2="6" class="onb-icon-stroke"/><line x1="18" y1="14" x2="21" y2="14" class="onb-icon-stroke"/></g>
          <text x="76" y="68" dominant-baseline="middle" class="onb-title">${L("本地 CPU", "Local CPU")}</text></g>
        <g class="onb-pop" style="--d:80ms"><rect x="26" y="104" width="126" height="46" rx="12" class="onb-card"/>
          <path d="M49,132 h14 a5,5 0 0 0 0,-10 a6,6 0 0 0 -11,-2 a4,4 0 0 0 -3,12 z" class="onb-icon-stroke"/>
          <text x="76" y="128" dominant-baseline="middle" class="onb-title">${L("云端 API", "Cloud API")}</text></g>
        <g class="onb-pop" style="--d:170ms">
          <path d="M154,67 C184,67 186,95 212,95" class="onb-arrow-dash"/>
          <path d="M154,127 C184,127 186,95 212,95" class="onb-arrow-dash"/>
          <path d="M209,91 L217,95 L209,99 Z" fill="var(--accent)"/></g>
        <g class="onb-pop" style="--d:250ms"><rect x="220" y="62" width="168" height="66" rx="14" class="onb-card-accent"/>
          <path d="M248,128 L240,142 L264,128" class="onb-card-accent"/>
          <text x="304" y="95" text-anchor="middle" dominant-baseline="middle" class="onb-card-text">${L("“帮我配个本地模型”", "“Set up a local model”")}</text>
          <g class="onb-tip" style="--d:420ms"><circle cx="382" cy="62" r="12" fill="#63d19a"/>
          <path d="M377,62 l3.5,3.5 l6.5,-7" fill="none" stroke="#0b1a12" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g></g>`);
    case "dreaming":
      return wrap(`<g class="onb-pop" style="--d:0ms"><g transform="translate(198,14)">
          <path d="M16,6 A11,11 0 1 0 26,20 A8.5,8.5 0 1 1 16,6 Z" fill="#c9a6ff" opacity="0.9"/>
          <circle cx="32" cy="8" r="1.8" fill="#f0b46c"/><circle cx="-2" cy="14" r="1.5" fill="#6aa9ff"/><circle cx="26" cy="24" r="1.2" fill="#c9a6ff"/></g></g>
        <g class="onb-pop" style="--d:40ms"><rect x="28" y="52" width="100" height="28" rx="7" transform="rotate(-4 78 66)" class="onb-card"/>
          <line x1="40" y1="66" x2="110" y2="66" transform="rotate(-4 78 66)" class="onb-skel"/></g>
        <g class="onb-pop" style="--d:90ms"><rect x="34" y="92" width="104" height="28" rx="7" transform="rotate(3 86 106)" class="onb-card"/>
          <line x1="46" y1="106" x2="120" y2="106" transform="rotate(3 86 106)" class="onb-skel"/></g>
        <g class="onb-pop" style="--d:140ms"><rect x="26" y="132" width="96" height="28" rx="7" transform="rotate(-2 74 146)" class="onb-card"/>
          <line x1="38" y1="146" x2="102" y2="146" transform="rotate(-2 74 146)" class="onb-skel"/></g>
        <path d="M140,66 C188,66 196,80 242,80" pathLength="100" class="onb-arrow-lav onb-draw" style="--d:180ms"/>
        <path d="M239,76 L247,80 L239,84 Z" fill="#c9a6ff" class="onb-tip" style="--d:390ms"/>
        <path d="M144,106 C192,106 196,92 242,92" pathLength="100" class="onb-arrow-lav onb-draw" opacity="0.55" style="--d:220ms"/>
        <path d="M134,146 C188,146 196,139 242,139" pathLength="100" class="onb-arrow-lav onb-draw" style="--d:260ms"/>
        <path d="M239,135 L247,139 L239,143 Z" fill="#c9a6ff" class="onb-tip" style="--d:450ms"/>
        <g class="onb-pop" style="--d:310ms"><rect x="250" y="58" width="142" height="46" rx="11" class="onb-card-lav"/>
          <circle cx="268" cy="81" r="4.5" fill="#c9a6ff"/>
          <text x="282" y="82" dominant-baseline="middle" class="onb-title">${L("用户偏好", "Preferences")}</text></g>
        <g class="onb-pop" style="--d:370ms"><rect x="250" y="116" width="142" height="46" rx="11" class="onb-card-accent"/>
          <circle cx="268" cy="139" r="4.5" fill="#6aa9ff"/>
          <text x="282" y="140" dominant-baseline="middle" class="onb-title">${L("项目档案", "Projects")}</text></g>`);
    case "archive":
      return wrap(`<g class="onb-pop" style="--d:0ms"><rect x="26" y="26" width="170" height="138" rx="13" class="onb-card"/>
          <text x="44" y="49" class="onb-title">${L("用户偏好", "Preferences")}</text>
          <rect x="42" y="64" width="138" height="24" rx="7" class="onb-row"/><line x1="54" y1="76" x2="136" y2="76" class="onb-skel"/>
          <rect x="42" y="96" width="138" height="24" rx="7" class="onb-row"/><line x1="54" y1="108" x2="154" y2="108" class="onb-skel"/>
          <rect x="42" y="128" width="138" height="24" rx="7" class="onb-row"/><line x1="54" y1="140" x2="118" y2="140" class="onb-skel"/></g>
        <g class="onb-pop" style="--d:100ms"><rect x="216" y="26" width="84" height="63" rx="11" class="onb-card-accent"/>
          <circle cx="232" cy="43" r="3.5" fill="#6aa9ff"/><text x="242" y="44" dominant-baseline="middle" class="onb-sub">${L("项目", "Project")}</text>
          <line x1="229" y1="62" x2="282" y2="62" class="onb-skel"/><line x1="229" y1="74" x2="266" y2="74" class="onb-skel"/>
          <g class="onb-tip" style="--d:320ms"><circle cx="292" cy="34" r="11" fill="var(--accent)"/>
          <path d="M288,38 l6.5,-6.5 l2,2 l-6.5,6.5 l-2.5,0.5 z" fill="#0c0e12"/></g></g>
        <g class="onb-pop" style="--d:160ms"><rect x="310" y="26" width="84" height="63" rx="11" class="onb-card"/>
          <circle cx="326" cy="43" r="3.5" fill="#c9a6ff"/><text x="336" y="44" dominant-baseline="middle" class="onb-sub">${L("项目", "Project")}</text>
          <line x1="323" y1="62" x2="376" y2="62" class="onb-skel"/><line x1="323" y1="74" x2="354" y2="74" class="onb-skel"/></g>
        <g class="onb-pop" style="--d:220ms"><rect x="216" y="101" width="84" height="63" rx="11" class="onb-card"/>
          <circle cx="232" cy="118" r="3.5" fill="#63d19a"/><text x="242" y="119" dominant-baseline="middle" class="onb-sub">${L("项目", "Project")}</text>
          <line x1="229" y1="137" x2="278" y2="137" class="onb-skel"/><line x1="229" y1="149" x2="260" y2="149" class="onb-skel"/></g>
        <g class="onb-pop" style="--d:270ms"><rect x="310" y="101" width="84" height="63" rx="11" class="onb-card"/>
          <circle cx="326" cy="118" r="3.5" fill="#f0b46c"/><text x="336" y="119" dominant-baseline="middle" class="onb-sub">${L("项目", "Project")}</text>
          <line x1="323" y1="137" x2="368" y2="137" class="onb-skel"/><line x1="323" y1="149" x2="350" y2="149" class="onb-skel"/></g>`);
    case "graph":
      return wrap(`<g class="onb-graph-edges onb-pop" style="--d:0ms">
          <line x1="64" y1="122" x2="126" y2="64"/><line x1="126" y1="64" x2="208" y2="136"/>
          <line x1="64" y1="122" x2="154" y2="104"/>
          <line x1="154" y1="104" x2="208" y2="136"/><line x1="154" y1="104" x2="196" y2="52"/></g>
        <line x1="126" y1="64" x2="154" y2="104" pathLength="100" stroke="#c9a6ff" stroke-width="2.4" opacity="0.95" class="onb-draw" style="--d:140ms"/>
        <g class="onb-pop" style="--d:40ms">
          <circle cx="154" cy="104" r="17" fill="rgba(201,166,255,0.2)" stroke="#c9a6ff" stroke-width="1.3"/>
          <circle cx="64" cy="122" r="7" fill="#6aa9ff"/><circle cx="126" cy="64" r="8" fill="#63d19a"/>
          <circle cx="196" cy="52" r="6.5" fill="#f0b46c"/><circle cx="208" cy="136" r="7" fill="#ef7b7b"/>
          <circle cx="154" cy="104" r="8.5" fill="#c9a6ff"/></g>
        <line x1="171" y1="100" x2="246" y2="96" stroke="#c9a6ff" stroke-width="1.4" stroke-dasharray="3 3" class="onb-tip" style="--d:260ms"/>
        <g class="onb-pop" style="--d:240ms"><rect x="248" y="44" width="146" height="104" rx="12" class="onb-card"/>
          <circle cx="266" cy="65" r="4" fill="#c9a6ff"/>
          <text x="276" y="66" dominant-baseline="middle" class="onb-title">${L("详情", "Details")}</text>
          <line x1="262" y1="86" x2="374" y2="86" class="onb-skel"/><line x1="262" y1="100" x2="348" y2="100" class="onb-skel"/>
          <rect x="262" y="116" width="76" height="20" rx="10" fill="rgba(239,123,123,0.14)" stroke="rgba(239,123,123,0.5)" stroke-width="1"/>
          <text x="300" y="127" text-anchor="middle" dominant-baseline="middle" fill="#ef7b7b" class="onb-sub">${L("删除连线", "Remove link")}</text></g>`);
    default:
      return wrap(`<g class="onb-pop" style="--d:0ms"><rect x="26" y="28" width="174" height="134" rx="13" class="onb-card"/>
          <text x="44" y="52" class="onb-title">${L("梦境审核", "Review")}</text>
          <rect x="42" y="66" width="142" height="44" rx="9" class="onb-row"/>
          <line x1="54" y1="82" x2="156" y2="82" class="onb-skel"/><line x1="54" y1="96" x2="128" y2="96" class="onb-skel"/>
          <rect x="42" y="120" width="66" height="26" rx="13" fill="rgba(99,209,154,0.16)" stroke="rgba(99,209,154,0.55)" stroke-width="1"/>
          <text x="75" y="134" text-anchor="middle" dominant-baseline="middle" fill="#63d19a" class="onb-sub">${L("✓ 确认", "✓ Confirm")}</text>
          <rect x="116" y="120" width="68" height="26" rx="13" fill="rgba(239,123,123,0.14)" stroke="rgba(239,123,123,0.5)" stroke-width="1"/>
          <text x="150" y="134" text-anchor="middle" dominant-baseline="middle" fill="#ef7b7b" class="onb-sub">${L("✕ 驳回", "✕ Reject")}</text></g>
        <g class="onb-pop" style="--d:140ms"><rect x="220" y="28" width="174" height="134" rx="13" class="onb-card"/>
          <text x="238" y="52" class="onb-title">${L("模型与后端", "Models & backends")}</text>
          <rect x="236" y="66" width="142" height="24" rx="12" class="onb-row"/>
          <circle cx="252" cy="78" r="3.5" fill="#6aa9ff"/><text x="264" y="79" dominant-baseline="middle" class="onb-sub">Embedding</text>
          <rect x="236" y="96" width="142" height="24" rx="12" class="onb-row"/>
          <circle cx="252" cy="108" r="3.5" fill="#c9a6ff"/><text x="264" y="109" dominant-baseline="middle" class="onb-sub">${L("关系判边", "Decision")}</text>
          <rect x="236" y="126" width="142" height="24" rx="12" class="onb-row"/>
          <circle cx="252" cy="138" r="3.5" fill="#63d19a"/><text x="264" y="139" dominant-baseline="middle" class="onb-sub">${L("梦境整理", "Dreaming")}</text></g>`);
  }
}

const ONBOARDING_STEPS = [
  {
    id: "write",
    group: "concept",
    zh: {
      title: "记忆怎么写",
      lead: "每次对话后，LLM 写入一条记忆包含两部分：用户问了什么（user_cue）和模型做了什么（text）。",
    },
    en: {
      title: "How memories are saved",
      lead: "After each turn, the LLM saves two parts: what you asked (user_cue) and what it did (text).",
    },
  },
  {
    id: "embedding",
    group: "concept",
    zh: {
      title: "Embedding 模型：按意思找记忆",
      lead: "每次用户问问题时，Embedding 模型会把语义相近的历史记忆找回来展示给 LLM。如果没有 Embedding 模型，也会自动回退到字符匹配模式！",
    },
    en: {
      title: "Embedding: recall by meaning",
      lead: "On every question, the Embedding model retrieves semantically similar memories for the LLM. No Embedding model? It automatically falls back to keyword matching!",
    },
  },
  {
    id: "decision",
    group: "concept",
    zh: {
      title: "判别模型：用逻辑关系校准召回",
      lead: "判别模型用来判断不同事件之间是否有逻辑关联；如果有的话，召回时就会自动通过关联来校准召回的准确性！",
    },
    en: {
      title: "Decision model: calibrate recall with logic",
      lead: "The decision model checks whether memories are logically related—when they are, recall uses those links to surface the latest truth!",
    },
  },
  {
    id: "cpu",
    group: "concept",
    zh: {
      title: "CPU 就能跑，不刚需显卡",
      lead: "当然！这两个模型都能在 CPU 上直接运行，并不刚需 GPU！你可以自由选择本地或者云端 API 服务来使用，一句话就可以让你的 Agent 帮你配置一个好用的本地模型。",
    },
    en: {
      title: "Runs on CPU—no GPU required",
      lead: "Both models run right on your CPU—no GPU required! Pick local or cloud APIs freely, or just ask your Agent in one sentence to set up a local model for you.",
    },
  },
  {
    id: "dreaming",
    group: "concept",
    zh: {
      title: "Dreaming：后台悄悄整理的助手",
      lead: "Dreaming 是负责在后台悄悄整理你的偏好和项目需求的助手。它会阅读你新增的记忆片段来进行联想和整理！",
    },
    en: {
      title: "Dreaming: quiet background organizer",
      lead: "Dreaming quietly reads your new memory snippets in the background, connects the dots, and organizes your preferences and project notes!",
    },
  },
  {
    id: "archive",
    group: "ui",
    zh: {
      title: "档案：你的偏好与项目资料",
      lead: "这里放着你的长期偏好和每个项目的背景资料，每次对话都会自动参考。平时不需要操心，想手动补充或改写随时点开就能编辑。",
    },
    en: {
      title: "Archive: preferences & projects",
      lead: "Your standing preferences and project backgrounds live here and are referenced automatically in every chat. Open any item anytime to add or edit.",
    },
  },
  {
    id: "graph",
    group: "ui",
    zh: {
      title: "星图：一眼看清记忆脉络",
      lead: "每颗光点是一条记忆，连线表示它们之间的逻辑关系。拖动平移、滚轮缩放，点开光点能看原文和前因后果；发现连错的线也能直接删掉。",
    },
    en: {
      title: "Star chart: see how memories connect",
      lead: "Each dot is a memory and each line is a logical link. Drag to pan, scroll to zoom, click any dot to inspect its source, and remove wrong links directly.",
    },
  },
  {
    id: "workspace",
    group: "ui",
    zh: {
      title: "梦境与设置：审核整理、管理模型",
      lead: "在「梦境」里随时审核后台整理出的变动，不满意一键驳回或让它重改，也能手动发起深度整理；在「设置」里管理三个模型、调整记忆预算或查看实时日志。",
    },
    en: {
      title: "Dreaming & Settings: review and configure",
      lead: "Review background updates in Dreaming—reject or revise anything, or run Deep Dreaming on demand. Manage all three models, memory budget, and live logs in Settings.",
    },
  },
];

let onboardingOpen = false;
let onboardingStep = 0;
let onboardingAutoHandled = false;
let onboardingPrevFocus = null;
let onboardingRaf = null;
let onboardingListenersBound = false;

function readOnboardingDone() {
  try {
    return window.localStorage.getItem(ONBOARDING_KEY) === "done";
  } catch {
    return false;
  }
}

function markOnboardingDone() {
  try {
    window.localStorage.setItem(ONBOARDING_KEY, "done");
  } catch {
    /* blocked localStorage / private mode */
  }
}

function getOnboardingFocusable() {
  const dialog = $("onboarding-dialog");
  if (!dialog) return [];
  return [...dialog.querySelectorAll(
    'button:not([disabled]):not([hidden]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter((el) => !el.hidden && el.style.display !== "none" && !el.closest("[hidden]"));
}

function computeSpotlightPlacement(rawRect, cardSize, viewport, headerBottom = 0) {
  const vw = Number(viewport?.vw) || 1024;
  const vh = Number(viewport?.vh) || 768;
  const margin = 12, gap = 14;
  const limit = vh - margin;
  const safeTop = Math.max(margin, Math.min(limit - 80, Number(headerBottom) || 0));
  const cardW = Math.min(vw - 2 * margin, cardSize.width || 380);
  const fullHeight = Math.min(limit - safeTop, cardSize.height || 300);
  const hi = {
    left: Math.max(8, rawRect.left), top: Math.max(safeTop, rawRect.top),
    right: Math.min(vw - 8, rawRect.right), bottom: Math.min(vh - 8, rawRect.bottom),
  };
  if (cardW <= 0 || fullHeight <= 0 || hi.right <= hi.left || hi.bottom <= hi.top) return null;

  const clamp = (value, lo, high) => Math.max(lo, Math.min(value, high));
  const ready = (left, top, maxHeight, side, rect = hi) => ({
    highlight: { left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top },
    dialog: { left, top, maxHeight }, side,
  });
  const x = clamp(hi.left, margin, vw - margin - cardW);
  const y = clamp(hi.top, safeTop, limit - fullHeight);
  const above = hi.top - gap - safeTop, below = limit - hi.bottom - gap;
  if (hi.right + gap + cardW <= vw - margin) return ready(hi.right + gap, y, fullHeight, "right");
  if (hi.left - gap - cardW >= margin) return ready(hi.left - gap - cardW, y, fullHeight, "left");
  if (below >= fullHeight) return ready(x, hi.bottom + gap, fullHeight, "bottom");
  if (above >= fullHeight) return ready(x, hi.top - gap - fullHeight, fullHeight, "top");

  // A large, wide canvas can be highlighted beside a compact bubble by
  // reserving a strip on the right; no bubble overlaps the visible highlight.
  const cutRight = vw - margin - cardW - gap;
  if (cutRight - hi.left >= 240) return ready(cutRight + gap, y, fullHeight, "right", { ...hi, right: cutRight });

  const onTop = above > below;
  const free = Math.max(above, below);
  if (free >= Math.min(165, (limit - safeTop) * 0.42)) {
    return ready(x, onTop ? safeTop : hi.bottom + gap, free, onTop ? "top" : "bottom");
  }
  const keep = Math.min(32, hi.bottom - hi.top);
  const room = (onTop ? hi.bottom - safeTop : limit - hi.top) - gap - keep;
  const height = Math.min(fullHeight, (limit - safeTop) * 0.60, room);
  if (height <= 0) return null;
  if (onTop) return ready(x, safeTop, height, "top", { ...hi, top: Math.max(hi.top, safeTop + height + gap) });
  const top = limit - height;
  return ready(x, top, height, "bottom", { ...hi, bottom: Math.min(hi.bottom, top - gap) });
}

function scrollTargetIntoViewIfNeeded(target) {
  if (!target || typeof target.getBoundingClientRect !== "function") return;
  const r = target.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return;
  const vh = window.innerHeight || 768;
  const headerH = ($("app-header")?.getBoundingClientRect?.().bottom) || 0;
  if (r.top < headerH || r.bottom > vh - 12) {
    if (typeof target.scrollIntoView === "function") {
      try { target.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch { target.scrollIntoView(); }
    }
  }
}

function positionOnboardingSpotlight({ allowScroll = false } = {}) {
  const layer = $("onboarding-modal");
  const spot = $("onboarding-spotlight");
  const dialog = $("onboarding-dialog");
  if (!layer || !spot || !dialog || !onboardingOpen) return;

  const spec = ONBOARDING_STEPS[onboardingStep];
  const target = spec?.target ? document.querySelector(spec.target) : null;

  if (!target) {
    layer.classList.add("is-centered");
    layer.classList.remove("is-anchored");
    spot.hidden = true;
    dialog.style.left = "";
    dialog.style.top = "";
    dialog.style.removeProperty("--tour-max-height");
    dialog.dataset.side = "center";
    return;
  }

  if (allowScroll) scrollTargetIntoViewIfNeeded(target);
  const rawRect = target.getBoundingClientRect ? target.getBoundingClientRect() : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const headerBottom = $("app-header")?.getBoundingClientRect?.().bottom || 0;

  // Prepare anchored measurement so dialog offsetWidth/offsetHeight reflect compact popover size
  layer.classList.remove("is-centered");
  layer.classList.add("is-anchored");
  const dialogRect = dialog.getBoundingClientRect ? dialog.getBoundingClientRect() : { width: 0, height: 0 };
  const cardSize = {
    width: dialogRect.width || dialog.offsetWidth || Math.min(400, vw - 24),
    height: Math.max(dialogRect.height, dialog.scrollHeight ? dialog.scrollHeight + 2 : 0) || dialog.offsetHeight || 300,
  };

  const placed = computeSpotlightPlacement(rawRect, cardSize, { vw, vh }, headerBottom);
  if (!placed) {
    layer.classList.add("is-centered");
    layer.classList.remove("is-anchored");
    spot.hidden = true;
    dialog.style.left = "";
    dialog.style.top = "";
    dialog.style.removeProperty("--tour-max-height");
    dialog.dataset.side = "center";
    return;
  }

  spot.hidden = false;
  spot.style.left = placed.highlight.left + "px";
  spot.style.top = placed.highlight.top + "px";
  spot.style.width = placed.highlight.width + "px";
  spot.style.height = placed.highlight.height + "px";
  dialog.style.left = placed.dialog.left + "px";
  dialog.style.top = placed.dialog.top + "px";
  dialog.style.setProperty("--tour-max-height", placed.dialog.maxHeight + "px");
  dialog.dataset.side = placed.side;
}

function scheduleSpotlightReposition() {
  if (!onboardingOpen || onboardingRaf !== null) return;
  const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
  onboardingRaf = raf(() => {
    onboardingRaf = null;
    if (onboardingOpen) positionOnboardingSpotlight({ allowScroll: false });
  });
}

function cancelSpotlightReposition() {
  if (onboardingRaf === null) return;
  const caf = window.cancelAnimationFrame || clearTimeout;
  caf(onboardingRaf);
  onboardingRaf = null;
}

function renderOnboardingStep() {
  const step = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, onboardingStep));
  onboardingStep = step;
  const spec = ONBOARDING_STEPS[step];
  const en = isEn();
  const copy = en ? spec.en : spec.zh;
  const previous = document.activeElement;
  const isFirst = step === 0;
  const isLast = step === ONBOARDING_STEPS.length - 1;

  if ($("onboarding-count")) {
    $("onboarding-count").textContent = `${String(step + 1).padStart(2, "0")} / ${String(ONBOARDING_STEPS.length).padStart(2, "0")}`;
  }
  if ($("onboarding-group")) {
    $("onboarding-group").dataset.onboardingGroup = spec.group;
    $("onboarding-group").textContent = spec.group === "concept" ? t("原理", "How it works") : t("界面", "Console");
  }
  if ($("onboarding-bar")) {
    $("onboarding-bar").style.width = `${((step + 1) / ONBOARDING_STEPS.length) * 100}%`;
  }
  if ($("onboarding-title")) $("onboarding-title").textContent = copy.title;
  if ($("onboarding-lead")) $("onboarding-lead").textContent = copy.lead;
  const head = document.querySelector("#onboarding-dialog .onboarding-head");
  if (head) {
    head.classList.remove("onb-head-in");
    void head.offsetWidth;
    head.classList.add("onb-head-in");
  }
  const body = $("onboarding-body");
  if (body) {
    body.innerHTML = onboardingSvg(spec.id, en);
    body.scrollTop = 0;
  }

  document.querySelectorAll("[data-ems-onboarding-step]").forEach((dot) => {
    const n = Number(dot.dataset.emsOnboardingStep);
    const active = n === step + 1;
    dot.classList.toggle("on", active);
    dot.setAttribute("aria-label", en ? `Step ${n}` : `第 ${n} 步`);
    if (active) dot.setAttribute("aria-current", "step");
    else dot.removeAttribute("aria-current");
  });

  const prevBtn = $("onboarding-prev");
  const nextBtn = $("onboarding-next");
  const settingsBtn = $("onboarding-settings");
  const finishBtn = $("onboarding-finish");

  if (prevBtn) prevBtn.disabled = isFirst;
  if (nextBtn) nextBtn.hidden = isLast;
  if (settingsBtn) settingsBtn.hidden = !isLast;
  if (finishBtn) finishBtn.hidden = !isLast;

  const layer = $("onboarding-modal");
  const spot = $("onboarding-spotlight");
  const dialog = $("onboarding-dialog");
  if (spot) spot.hidden = true;
  if (layer) {
    layer.classList.add("is-centered");
    layer.classList.remove("is-anchored");
  }
  if (dialog) {
    dialog.style.left = "";
    dialog.style.top = "";
    dialog.style.removeProperty("--tour-max-height");
    dialog.dataset.side = "center";
  }

  if (onboardingOpen && dialog?.contains(previous)) {
    if (previous !== dialog && (previous.hidden || previous.disabled)) {
      const targetBtn = isLast ? settingsBtn : nextBtn;
      if (targetBtn && !targetBtn.hidden && !targetBtn.disabled) targetBtn.focus();
      else dialog.focus();
    }
  }
}

function setOnboardingStep(nextStep) {
  onboardingStep = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, nextStep));
  renderOnboardingStep();
}

function handleOnboardingKeydown(e) {
  if (!onboardingOpen) return;
  if (e.key === "Escape") {
    e.preventDefault();
    dismissOnboarding();
    return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (onboardingStep > 0) setOnboardingStep(onboardingStep - 1);
    return;
  }
  if (e.key === "ArrowRight") {
    e.preventDefault();
    if (onboardingStep < ONBOARDING_STEPS.length - 1) setOnboardingStep(onboardingStep + 1);
    return;
  }
  if (e.key === "Tab") {
    const focusables = getOnboardingFocusable();
    const dialog = $("onboarding-dialog");
    if (!focusables.length) {
      e.preventDefault();
      if (dialog) dialog.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || active === dialog || !dialog?.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || active === dialog || !dialog?.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }
}

function bindOnboardingListeners() {
  if (onboardingListenersBound) return;
  onboardingListenersBound = true;
  document.addEventListener("keydown", handleOnboardingKeydown);
  window.addEventListener("resize", scheduleSpotlightReposition);
  window.addEventListener("scroll", scheduleSpotlightReposition, true);
}

function unbindOnboardingListeners() {
  if (!onboardingListenersBound) return;
  onboardingListenersBound = false;
  document.removeEventListener("keydown", handleOnboardingKeydown);
  window.removeEventListener("resize", scheduleSpotlightReposition);
  window.removeEventListener("scroll", scheduleSpotlightReposition, true);
}

function openOnboarding(step = 0) {
  const backdrop = $("onboarding-modal");
  const dialog = $("onboarding-dialog");
  if (!backdrop || !dialog) return;
  if (!onboardingOpen) {
    onboardingPrevFocus = document.activeElement && !backdrop.contains(document.activeElement)
      ? document.activeElement
      : null;
    bindOnboardingListeners();
  }
  onboardingOpen = true;
  onboardingStep = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, step));
  backdrop.hidden = false;
  backdrop.removeAttribute("aria-hidden");
  backdrop.classList.add("on");
  renderOnboardingStep();
  dialog.focus();
}

function closeOnboarding({ openSettings = false } = {}) {
  const backdrop = $("onboarding-modal");
  const dialog = $("onboarding-dialog");
  const spot = $("onboarding-spotlight");
  onboardingOpen = false;
  cancelSpotlightReposition();
  unbindOnboardingListeners();
  if (archiveData) renderArchive();
  if (graphState.data || $("graph-tour-empty")) drawGraph();
  if (spot) spot.hidden = true;
  if (backdrop) {
    backdrop.classList.remove("on", "is-centered", "is-anchored");
    backdrop.hidden = true;
    backdrop.setAttribute("aria-hidden", "true");
  }
  const prev = onboardingPrevFocus;
  onboardingPrevFocus = null;
  if (openSettings) {
    showTab("settings");
    if (typeof applySettingsSubtab === "function") applySettingsSubtab("models");
    const card = $("engine-models-card");
    if (card && typeof card.scrollIntoView === "function") {
      setTimeout(() => { try { card.scrollIntoView({ behavior: "smooth", block: "start" }); } catch { card.scrollIntoView(); } }, 80);
    }
    return;
  }
  if (prev && prev !== document.body && prev.isConnected && !backdrop?.contains(prev) && typeof prev.focus === "function") {
    prev.focus();
  } else if (dialog && (backdrop?.contains(document.activeElement) || document.activeElement === dialog)) {
    if (typeof document.activeElement.blur === "function") document.activeElement.blur();
  }
}

function dismissOnboarding(opts = {}) {
  markOnboardingDone();
  closeOnboarding(opts);
}

function maybeAutoOpenOnboarding() {
  if (onboardingAutoHandled) return;
  onboardingAutoHandled = true;
  if (readOnboardingDone()) return;
  if ($("restart-modal")?.classList.contains("on") || $("shutdown-modal")?.classList.contains("on")) return;
  openOnboarding(0);
}

if ($("onboarding-open")) {
  $("onboarding-open").onclick = () => openOnboarding(0);
}
if ($("onboarding-modal")) {
  $("onboarding-modal").addEventListener("click", (e) => {
    if (!onboardingOpen) return;
    if (e.target === e.currentTarget) dismissOnboarding();
  });
}
if ($("onboarding-close")) $("onboarding-close").onclick = () => { if (onboardingOpen) dismissOnboarding(); };
if ($("onboarding-skip")) $("onboarding-skip").onclick = () => { if (onboardingOpen) dismissOnboarding(); };
if ($("onboarding-prev")) {
  $("onboarding-prev").onclick = () => { if (onboardingOpen && onboardingStep > 0) setOnboardingStep(onboardingStep - 1); };
}
if ($("onboarding-next")) {
  $("onboarding-next").onclick = () => {
    if (onboardingOpen && onboardingStep < ONBOARDING_STEPS.length - 1) setOnboardingStep(onboardingStep + 1);
  };
}
if ($("onboarding-finish")) $("onboarding-finish").onclick = () => { if (onboardingOpen) dismissOnboarding(); };
if ($("onboarding-settings")) {
  $("onboarding-settings").onclick = () => { if (onboardingOpen) dismissOnboarding({ openSettings: true }); };
}
document.querySelectorAll("[data-ems-onboarding-step]").forEach((dot) => {
  dot.onclick = () => {
    if (!onboardingOpen) return;
    setOnboardingStep(Number(dot.dataset.emsOnboardingStep) - 1);
  };
});

// Expose helpers for deterministic unit verification in jsdom
window.computeSpotlightPlacement = computeSpotlightPlacement;
window.setUiLanguage = (lang) => { manualLangOverride = true; applyLanguage(lang); };

/* ------------------------------------------------------------------ ambient glow + rim hover */

(function setupAmbientGlow() {
  const el = $("ambient");
  if (!el || typeof requestAnimationFrame !== "function") return;
  const reduce = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  let curX = (window.innerWidth || 0) / 2;
  let curY = (window.innerHeight || 0) / 2;
  let targetX = curX;
  let targetY = curY;
  let raf = 0;
  const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  const frame = () => {
    raf = 0;
    if (document.hidden || (reduce && reduce.matches)) return;
    const dx = targetX - curX;
    const dy = targetY - curY;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
      curX = targetX;
      curY = targetY;
      el.style.transform = `translate3d(${curX}px, ${curY}px, 0)`;
      return;
    }
    curX += dx * 0.12;
    curY += dy * 0.12;
    el.style.transform = `translate3d(${curX}px, ${curY}px, 0)`;
    raf = requestAnimationFrame(frame);
  };
  const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
  window.addEventListener("pointermove", (e) => {
    if (reduce && reduce.matches) return;
    targetX = e.clientX;
    targetY = e.clientY;
    if (!el.hasAttribute("data-on")) el.setAttribute("data-on", "");
    wake();
  }, { passive: true });
  document.addEventListener("mouseleave", () => {
    el.removeAttribute("data-on");
    stop();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  if (reduce && typeof reduce.addEventListener === "function") {
    reduce.addEventListener("change", () => {
      if (reduce.matches) { stop(); el.removeAttribute("data-on"); }
    });
  }
})();

(function setupRimHover() {
  const selector = ".card, .project-card, .pref-item, .pack";
  let host = null;
  let layer = null;
  let light = null;
  const clear = () => {
    if (host) host.removeAttribute("data-rim");
    if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
    host = null;
    layer = null;
    light = null;
  };
  const ensure = (el) => {
    if (host === el) return;
    clear();
    host = el;
    el.setAttribute("data-rim", "");
    layer = document.createElement("span");
    layer.className = "rim-layer";
    layer.setAttribute("aria-hidden", "true");
    light = document.createElement("i");
    light.className = "rim-light";
    light.setAttribute("aria-hidden", "true");
    layer.appendChild(light);
    el.appendChild(layer);
  };
  document.addEventListener("pointerover", (e) => {
    if (host && !host.isConnected) clear();
    const el = e.target && e.target.closest ? e.target.closest(selector) : null;
    if (el) ensure(el);
    else if (host && !host.contains(e.target)) clear();
  });
  document.addEventListener("pointermove", (e) => {
    if (!host || !light) return;
    if (!host.isConnected) { clear(); return; }
    const r = host.getBoundingClientRect ? host.getBoundingClientRect() : null;
    if (!r || !r.width || !r.height) return;
    light.style.transform = `translate3d(${e.clientX - r.left}px, ${e.clientY - r.top}px, 0)`;
  });
  document.addEventListener("pointerout", (e) => {
    if (host && !host.contains(e.relatedTarget)) clear();
  });
  window.addEventListener("blur", clear);
})();

window.addEventListener("resize", () => { positionNavPill(false); });

(function setupGlidePill() {
  const pill = document.createElement("span");
  pill.className = "glide-pill";
  pill.setAttribute("aria-hidden", "true");
  document.body.appendChild(pill);
  const selector = ".pref-item, .session-row, .dream-claim-item, .project-card:not(.example-card), .ems-node-row";
  let current = null;
  const hidden = () => { current = null; pill.classList.remove("on"); };
  const place = (el) => {
    if (!el || el === current) return;
    const row = el.closest(selector);
    if (!row || !row.closest(".archive-list, #dream-claims-list, .project-grid, #pack-list, #dreaming-model-list")) { hidden(); return; }
    const r = row.getBoundingClientRect ? row.getBoundingClientRect() : null;
    if (!r || !r.width || !r.height) return;
    current = row;
    pill.style.width = `${r.width}px`;
    pill.style.height = `${r.height}px`;
    pill.style.transform = `translate3d(${r.left}px, ${r.top}px, 0)`;
    pill.classList.toggle("flat", !!row.closest(".project-grid"));
    pill.classList.add("on");
  };
  document.addEventListener("pointerover", (e) => { place(e.target); });
  document.addEventListener("pointerout", (e) => {
    if (current && (!e.relatedTarget || !current.contains(e.relatedTarget))) hidden();
  });
  document.addEventListener("focusin", (e) => { place(e.target); });
  document.addEventListener("focusout", () => hidden());
  window.addEventListener("scroll", hidden, true);
  window.addEventListener("resize", hidden);
})();

/* ------------------------------------------------------------------ loop */

async function tick() {
  refreshHealth();
  const onLogs = activeTab === "settings" && settingsSubTab === "logs";
  if ($("log-follow")?.checked && onLogs) refreshLogs().catch(() => {});
  if (activeTab === "archive") {
    try { await refreshArchive(); } catch (e) { toast(e.message, "err"); }
  } else if (activeTab === "dreaming") {
    try { await refreshDreaming(); } catch (e) { toast(e.message, "err"); }
  }
  setTimeout(tick, activeTab === "archive" ? overviewDelay : 5000);
}
tick();

applyLanguage(uiLang);
refreshHealth();
showTab(location.hash.replace("#", "") || "archive");
maybeAutoOpenOnboarding();
