import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { test, expect } from "vitest";
import { useKnowledgeModels } from "../../hooks/useKnowledgeModels";
import { i18n } from "../../i18n/setup";
import { KnowledgeModelSteps } from "./KnowledgeModelSteps";

test("OCR shows verification errors on its own step and offers repair in Chinese", async () => {
  const client = new QueryClient();
  const before = i18n.language;
  const Step = () => <KnowledgeModelSteps models={useKnowledgeModels(true)} ocr locked={false} />;
  try {
    await i18n.changeLanguage("zh");
    client.setQueryData(["knowledge-models", "ocr"], {
      installed: false,
      phase: "error",
      progress: { current: "verify" },
      components: [],
    });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <Step />
      </QueryClientProvider>,
    );
    expect(html).toContain("OCR（可选）");
    expect(html).toContain(i18n.t("knowledgeSettings.verifyError"));
    expect(html).toContain("OCR · 重试安装");
    expect(html).not.toContain(i18n.t("knowledgeSettings.verify") + "</h4>");
  } finally {
    client.clear();
    await i18n.changeLanguage(before);
  }
});
