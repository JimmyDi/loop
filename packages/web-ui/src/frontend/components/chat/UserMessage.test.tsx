import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import "../../i18n/setup";
import { UserMessage } from "./UserMessage";
import { promptContent } from "../../../shared/prompt-images";

let browser: JSDOM["window"];

beforeEach(() => {
  browser = new JSDOM().window;
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
});

afterEach(() => {
  vi.unstubAllGlobals();
  browser.close();
});

test("UserMessage renders sanitized Markdown and keeps its copy action", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <UserMessage
        message={{
          role: "user",
          content: "## Request\n\n- **Review** the config\n\n<script>text</script>",
          timestamp: 0,
        }}
      />
    </QueryClientProvider>,
  );

  expect(html).toContain("<h2>Request</h2>");
  expect(html).toContain("<li><strong>Review</strong> the config</li>");
  expect(html).not.toContain("<script>");
  expect(html).toContain("Copy");
  const imageMessage = renderToStaticMarkup(
    <UserMessage
      message={{
        role: "user",
        timestamp: 0,
        content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
      }}
    />,
  );
  expect(imageMessage).toContain("data:image/png;base64,AAAA");
  expect(imageMessage).toContain("Image attachment 1");
  client.clear();
});

test("sent images, text files and artifacts share the composer attachment cards", () => {
  const files = [
    { name: "example.html", text: "<script>example</script>" },
    { name: "notes.md", text: "" },
    { name: "long-file-name-".repeat(12) + ".py", text: "example = 1" },
  ];
  const image = { type: "image" as const, mimeType: "image/png", data: "AAAA" };
  const artifact = {
    sessionId: "00000000-0000-0000-0000-000000000001",
    artifactId: "00000000-0000-0000-0000-000000000002",
    name: "answers.txt",
    path: "attachments/answers.txt",
  };
  const html = renderToStaticMarkup(
    <UserMessage
      sessionId="receiving-chat"
      skills={[
        { id: "review-source", name: "Review" },
        { id: "escaped-source", name: "<script>skill</script>" },
      ]}
      message={{
        role: "user",
        timestamp: 0,
        content: promptContent("Review", [image], files, undefined, [artifact]),
      }}
    />,
  );
  expect(html).toContain("example.html");
  expect(html).toContain("<details");
  expect(html).toContain("&lt;script&gt;example&lt;/script&gt;");
  expect(html).toContain("Review");
  expect(html).not.toContain("reference content");
  expect(html).not.toContain("<script>");
  browser.document.body.innerHTML = html;
  const attachments = browser.document.querySelector(".chat-attachments[data-draft=false]")!;
  const cards = [...attachments.querySelectorAll(".chat-attachment-card")];
  expect(cards.map((card) => card.querySelector(".chat-attachment-label")?.textContent)).toEqual([
    "Image attachment 1.png",
    ...files.map((file) => file.name),
    artifact.name,
  ]);
  expect(
    cards.map((card) => card.querySelector(".chat-attachment-extension")?.textContent),
  ).toEqual([".png", ".html", ".md", ".py", ".txt"]);
  expect(cards[0]?.querySelector("summary svg")?.getAttribute("data-type")).toBe("image");
  expect(cards[0]?.querySelector("details")?.open).toBe(false);
  expect(cards[0]?.querySelector("details img")?.getAttribute("src")).toBe(
    "data:image/png;base64,AAAA",
  );
  expect(cards.at(-1)?.querySelector("a svg")?.getAttribute("data-type")).toBe("document");
  expect(cards.at(-1)?.querySelector("a")?.getAttribute("href")).toBe(
    "/api/sessions/receiving-chat/artifact-attachments/" +
      artifact.sessionId +
      "/" +
      artifact.artifactId,
  );
  expect(attachments.querySelector("button")).toBeNull();
  const bubble = browser.document.querySelector(".user-message-text")!;
  const skills = bubble.querySelectorAll(".user-message-skill");
  expect([...skills].map((skill) => skill.textContent)).toEqual([
    "Review",
    "<script>skill</script>",
  ]);
  expect(skills[0]?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(bubble.querySelector(".markdown-text p")?.textContent).toBe("Review");
  expect(bubble.querySelectorAll("button")).toHaveLength(2);
});

test("skill-only user messages retain a bubble and copy action", () => {
  const message = { role: "user" as const, content: "", timestamp: 0 };
  const html = renderToStaticMarkup(
    <UserMessage message={message} skills={[{ id: "review", name: "Review" }]} />,
  );
  expect(html).toContain('class="user-message-text"');
  expect(html).toContain('class="user-message-skill"');
  expect(html).toContain("Review");
  expect(html).toContain("Copy");
  expect(message.content).toBe("");
});

test("leading skill invocations appear once when the corresponding skill labels are present", () => {
  const content = [
    "$review $publish-video",
    "",
    "## Request",
    "",
    "Keep the literal $review here.",
  ].join("\n");
  const html = renderToStaticMarkup(
    <UserMessage
      message={{ role: "user", content, timestamp: 0 }}
      skills={[
        { id: "review", name: "review" },
        { id: "publish", name: "publish-video" },
      ]}
    />,
  );
  browser.document.body.innerHTML = html;
  const labels = browser.document.querySelectorAll(".user-message-skill");
  expect([...labels].map((label) => label.textContent)).toEqual(["review", "publish-video"]);
  expect(browser.document.querySelector(".markdown-text")?.textContent).not.toContain(
    "$publish-video",
  );
  expect(html).toContain("<h2>Request</h2>");
  expect(html).toContain("Keep the literal $review here.");
});

test.each([
  ["$review", []],
  ["$review $unresolved", [{ id: "review", name: "review" }]],
  ["    $review", [{ id: "review", name: "review" }]],
])(
  "preserves prompt text when the labels do not replace the whole invocation line (%s)",
  (content, skills) => {
    const html = renderToStaticMarkup(
      <UserMessage message={{ role: "user", content, timestamp: 0 }} skills={skills} />,
    );
    expect(html).toContain("$review");
  },
);

test("form submissions display only the message text", () => {
  const form = {
    name: "preferences",
    fields: [{ name: "frequency", label: "通知频率", value: "weekly", displayText: "每周" }],
  };
  const html = renderToStaticMarkup(
    <UserMessage
      message={{ role: "user", timestamp: 0, content: promptContent("已提交偏好", [], [], form) }}
    />,
  );
  expect(html).toContain("已提交偏好");
  expect(html).not.toContain("weekly");
  expect(html).not.toContain("每周");
  expect(html).not.toContain("Submitted form data");
});

test("sent knowledge chips stay above their own message without composer controls", () => {
  const sources = [
    { id: "a", name: "guide.md" },
    { id: "b", name: "<notes>.txt" },
  ];
  const content = promptContent("Question", [], [], undefined, [], sources);
  const client = new QueryClient();
  const root = browser.document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <UserMessage message={{ role: "user", timestamp: 1, content }} />
      <UserMessage message={{ role: "user", timestamp: 2, content: "Question" }} />
    </QueryClientProvider>,
  );
  const chips = root.querySelectorAll(".user-message-sources");
  expect(chips).toHaveLength(1);
  expect(chips[0]?.nextElementSibling?.textContent?.trim()).toBe("Question");
  expect(chips[0]?.textContent).toBe("guide.md<notes>.txt");
  expect(chips[0]?.querySelectorAll("svg + b")).toHaveLength(2);
  expect(chips[0]?.querySelector("button")).toBeNull();
  expect(root.lastElementChild?.querySelector(".user-message-sources")).toBeNull();
  client.clear();
});
