import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { i18n } from "../../i18n/setup";
import { ModelRetryStatus } from "./ModelRetryStatus";

test("the live status displays the attempt count in English and Chinese", async () => {
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    const english = renderToStaticMarkup(<ModelRetryStatus attempt={3} maxRetries={5} />);
    expect(english).toContain('data-active="true"');
    const history = renderToStaticMarkup(
      <ModelRetryStatus attempt={3} maxRetries={5} active={false} />,
    );
    expect(history).toContain('data-active="false"');
    expect(history).not.toContain('role="status"');
    expect(english).toContain('role="status"');
    expect(english).toContain('aria-hidden="true"');
    expect(english).toContain("Reconnecting 3/5");
    await i18n.changeLanguage("zh");
    expect(renderToStaticMarkup(<ModelRetryStatus attempt={5} maxRetries={5} />)).toContain(
      "正在重连 5/5",
    );
  } finally {
    await i18n.changeLanguage(language);
  }
});
