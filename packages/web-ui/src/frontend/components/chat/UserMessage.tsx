import { memo } from "react";
import type { Ref } from "react";

import type { Message } from "../../../shared/protocol";
import type { LoadedSkill } from "../../../shared/skills";
import { queuedContent } from "../../../shared/queued-content";
import { IMAGE_TYPES } from "../../../shared/prompt-images";
import { copySkillMessage } from "../../lib/skill-clipboard";
import { MarkdownText } from "./MarkdownText";
import { MessageFooter } from "./MessageFooter";
import { ChatAttachments } from "./ChatAttachments";
import { UserMessageSkill } from "./UserMessageSkill";
import "./UserMessage.css";

const UserMessageView = ({
  message,
  skills = [],
  workspaceId,
  sessionId,
  ref,
}: {
  message: Extract<Message, { role: "user" }>;
  skills?: Pick<LoadedSkill, "id" | "name" | "description">[];
  workspaceId?: string;
  sessionId?: string;
  ref?: Ref<HTMLElement>;
}) => {
  const { text, files, artifacts, images: attachedImages } = queuedContent(message.content);
  const copied = copySkillMessage(text, skills);
  const images = attachedImages.filter((part) => IMAGE_TYPES.includes(part.mimeType));

  return (
    <article className="user-message" ref={ref}>
      <ChatAttachments images={images} files={files} artifacts={artifacts} sessionId={sessionId} />
      {(text || skills.length > 0) && (
        <div className="user-message-text">
          {skills.map((skill) => (
            <UserMessageSkill key={skill.id} skill={skill} workspaceId={workspaceId} />
          ))}
          {text && <MarkdownText text={text} />}
        </div>
      )}
      <MessageFooter
        timestamp={message.timestamp}
        text={copied.text}
        html={copied.html}
        messageRole="user"
      />
    </article>
  );
};

export const UserMessage = memo(UserMessageView);
