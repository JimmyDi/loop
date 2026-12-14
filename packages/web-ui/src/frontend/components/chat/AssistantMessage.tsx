import { memo } from "react";

import type { Message, ToolView, PromptTiming } from "../../../shared/protocol";
import { messageText } from "../../../shared/message-text";
import { AssistantContent } from "./AssistantContent";
import { MessageFooter } from "./MessageFooter";
import { PromptDuration } from "./PromptDuration";
import "./AssistantMessage.css";

const AssistantMessageView = ({
  message,
  messageIndex,
  tools,
  streaming = false,
  generating = streaming,
  showFooter = true,
  timing,
}: {
  message: Extract<Message, { role: "assistant" }>;
  messageIndex?: number;
  tools: Record<string, ToolView>;
  streaming?: boolean;
  generating?: boolean;
  showFooter?: boolean;
  timing?: PromptTiming;
}) => (
  <article className="assistant-message" aria-busy={streaming}>
    {timing && <PromptDuration timing={timing} />}
    <div className="assistant-body">
      <AssistantContent
        message={message}
        messageIndex={messageIndex}
        tools={tools}
        streaming={streaming}
        generating={generating}
      />
      {!streaming && showFooter && (
        <MessageFooter
          timestamp={message.timestamp}
          text={messageText(message)}
          messageRole="assistant"
        />
      )}
    </div>
  </article>
);

export const AssistantMessage = memo(AssistantMessageView, (previous, next) => {
  if (
    previous.message !== next.message ||
    previous.messageIndex !== next.messageIndex ||
    previous.streaming !== next.streaming ||
    previous.generating !== next.generating ||
    previous.showFooter !== next.showFooter ||
    previous.timing !== next.timing
  )
    return false;
  return previous.message.content.every(
    (part) => part.type !== "toolCall" || previous.tools[part.id] === next.tools[part.id],
  );
});
