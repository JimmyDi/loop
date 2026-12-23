import { i18n } from "./setup";

const en = {
  steps: "Semantic search setup",
  privacy:
    "Loop indexes documents and ranks results on this computer. The chat model may receive document names and matching passages from the sources you select.",
  models: "Search models",
  modelInfo: "{{label}} model details",
  embedding: "Embedding",
  reranking: "Reranking",
  verify: "Verify models",
  automatic: "Loop tests both models automatically after installation.",
  ready: "Both models are ready. Loop indexes your documents in the background.",
  verifying: "Checking both models…",
  preparing: "Preparing download…",
  paused: "Download paused",
  readError: "Could not load model status.",
  unavailable: "The search package or runtime is unavailable for this platform. Try again later.",
  noSpace: "Free up disk space and try again.",
  installError: "Setup failed. Check your connection and retry.",
  verifyError: "Model verification failed. Retry setup to check and repair the files.",
  pause: "Pause",
  resume: "Resume download",
  retry: "Retry setup",
  refresh: "Reload status",
  repair: "Repair installation",
  download: "Download and install",
};

const zh: Record<keyof typeof en, string> = {
  steps: "语义检索设置",
  privacy:
    "文档向量化和结果重排均在本机完成。你选为知识来源的文档名称和匹配片段可能会发送给对话模型。",
  models: "检索模型",
  modelInfo: "{{label}}模型详情",
  embedding: "向量化",
  reranking: "结果重排",
  verify: "验证模型",
  automatic: "安装后，Loop 会自动测试两个模型。",
  ready: "两个模型均已就绪，Loop 会在后台为文档建立索引。",
  verifying: "正在验证两个模型…",
  preparing: "正在准备下载…",
  paused: "下载已暂停",
  readError: "无法读取模型状态。",
  unavailable: "当前平台的检索资源或运行时暂不可用，请稍后重试。",
  noSpace: "磁盘空间不足，请释放空间后重试。",
  installError: "安装失败，请检查网络后重试。",
  verifyError: "模型验证失败，请重试安装以检查并修复文件。",
  pause: "暂停",
  resume: "继续下载",
  retry: "重试安装",
  refresh: "重新加载状态",
  repair: "修复安装",
  download: "下载并安装",
};

for (const [language, knowledgeSettings] of Object.entries({ en, zh }))
  i18n.addResourceBundle(language, "translation", { knowledgeSettings }, true, true);
