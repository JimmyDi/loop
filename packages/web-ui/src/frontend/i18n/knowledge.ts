import { i18n } from "./setup";

i18n.addResourceBundle(
  "en",
  "translation",
  {
    knowledgeHint:
      "Enter a project-relative file or folder. Each path creates a separate collection. Refresh to apply file changes.",
    knowledgeAdd: "Add and index",
    knowledgePath: "Project path",
    knowledgeCount: "{{count}} files",
    knowledgeHybrid: "Hybrid",
    knowledgeFullText: "Full text",
    knowledgeRemote:
      "Embedding is configured. Indexing and search send passages and queries to that service.",
    knowledgeRefresh: "Refresh",
    knowledgeRemove: "Remove index",
    knowledgeEnable: "Enable",
    knowledgeDisable: "Disable",
    knowledgeError:
      "Could not complete the operation. Check the path, format, size and embedding configuration.",
  },
  true,
  true,
);

i18n.addResourceBundle(
  "zh",
  "translation",
  {
    knowledgeHint:
      "填写相对项目根目录的文件或目录路径，每个路径建立一个独立的知识库。刷新后应用文件变更。",
    knowledgeAdd: "添加并索引",
    knowledgePath: "项目内路径",
    knowledgeCount: "{{count}} 个文件",
    knowledgeHybrid: "混合检索",
    knowledgeFullText: "全文检索",
    knowledgeRemote: "已配置 Embedding，索引和查询时会向该服务发送文档片段和查询文本。",
    knowledgeRefresh: "刷新",
    knowledgeRemove: "移除索引",
    knowledgeEnable: "启用",
    knowledgeDisable: "禁用",
    knowledgeError: "操作失败。请检查文件路径、格式、大小及 Embedding 配置。",
  },
  true,
  true,
);
