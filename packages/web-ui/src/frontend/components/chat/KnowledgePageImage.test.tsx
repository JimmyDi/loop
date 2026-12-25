import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import "../../i18n/setup";
import { KnowledgePageImage } from "./KnowledgePageImage";

test("only renders a cached page in its own task", () => {
  const client = new QueryClient();
  client.setQueryData(["knowledge-page", "one", "doc", 1], { data: "AA==" });
  const render = (sessionId: string) =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <KnowledgePageImage visible sessionId={sessionId} link="doc" page={1} />
      </QueryClientProvider>,
    );
  expect(render("one")).toContain("data:image/jpeg;base64,AA==");
  expect(render("two")).not.toContain("<img");
  client.clear();
});
