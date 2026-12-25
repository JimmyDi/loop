import { lazy, Suspense, useContext } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { useTranslation } from "react-i18next";

import type { Message, ToolView } from "../../../shared/protocol";
import { ErrorNotice } from "../ui/ErrorNotice";
import { prefix as citationPrefix } from "../../../shared/citation-ranges";
import { MessageImageContext } from "../../lib/message-image-context";
import { isRemoteClient } from "../../lib/remote-session";
import { MarkdownText } from "./MarkdownText";
import { groupAssistantContent } from "./assistant-content";
import { ToolGroup } from "./ToolGroup";
import { splitOpenUiBlocks } from "./openui-blocks";

const CitedMarkdown = lazy(() =>
  import("./CitedMarkdown").then(({ CitedMarkdown }) => ({ default: CitedMarkdown })),
);

const OpenUiCard = lazy(() => import("./OpenUiCard"));

export const AssistantContent = ({
  message,
  messageIndex,
  tools,
  streaming = false,
  generating = false,
}: {
  message: Extract<Message, { role: "assistant" }>;
  messageIndex?: number;
  tools: Record<string, ToolView>;
  streaming?: boolean;
  generating?: boolean;
}) => {
  const { t } = useTranslation();
  const session = useContext(MessageImageContext);
  return (
    <>
      {groupAssistantContent(message.content).map((part, index, blocks) => {
        if (part.type === "text") {
          const canRenderOpenUi =
            generating || message.stopReason === "stop" || message.stopReason === "toolUse";
          return splitOpenUiBlocks(
            part.text,
            generating && index === blocks.length - 1,
            canRenderOpenUi,
          ).map((block) => {
            const key = part.key + ":" + block.offset;
            if (block.type === "markdown") {
              if (session && block.raw.includes(citationPrefix) && !isRemoteClient())
                return (
                  <Suspense
                    key={key}
                    fallback={<MarkdownText text={block.raw} streaming={streaming} />}
                  >
                    <CitedMarkdown session={session} text={block.raw} streaming={streaming} />
                  </Suspense>
                );
              return <MarkdownText key={key} text={block.raw} streaming={streaming} />;
            }
            const fallback = <MarkdownText text={block.raw} streaming={streaming} />;
            return (
              <ErrorBoundary
                key={key}
                resetKeys={[block.response]}
                fallback={
                  <>
                    <ErrorNotice error={t("openUi.renderFailed")} />
                    {fallback}
                  </>
                }
              >
                <Suspense fallback={<p role="status">{t("openUi.loadingCard")}</p>}>
                  <OpenUiCard
                    response={block.response}
                    mapScope={
                      messageIndex === undefined
                        ? undefined
                        : JSON.stringify([messageIndex, message.timestamp, key])
                    }
                    streaming={block.streaming}
                    fallback={fallback}
                  />
                </Suspense>
              </ErrorBoundary>
            );
          });
        }

        return (
          <ToolGroup
            key={part.key}
            generating={generating && index === blocks.length - 1}
            tools={part.calls.map(
              (call) =>
                tools[call.id] ?? {
                  id: call.id,
                  name: call.name,
                  args: call.arguments,
                  status: "waiting",
                },
            )}
          />
        );
      })}
    </>
  );
};
