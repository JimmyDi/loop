import { useTranslation } from "react-i18next";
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
import { knowledgeIcon } from "../../lib/knowledge-icon";
import "../../i18n/library";
import "../knowledge/TaskSources.css";
import "./UserMessage.css";

const visibleMessageText = (text: string, skills: { name: string }[]) => {
  if (!skills.length) return text;

  const invocations = new Set(skills.map(({ name }) => "$" + name));
  const lines = text.split("\n");
  let removedInvocation = false;
  let index = 0;
  for (const line of lines) {
    if (line.trim()) {
      if (
        !line
          .trimEnd()
          .split(/[ \t]+/)
          .every((token) => invocations.has(token))
      )
        break;
      removedInvocation = true;
    }
    index++;
  }
  return removedInvocation ? lines.slice(index).join("\n") : text;
};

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
  const { t } = useTranslation();
  const {
    text,
    files,
    artifacts,
    sources,
    images: attachedImages,
  } = queuedContent(message.content);
  const visibleText = visibleMessageText(text, skills);
  const copied = copySkillMessage(text, skills);
  const images = attachedImages.filter((part) => IMAGE_TYPES.includes(part.mimeType));

  return (
    <article className="user-message" ref={ref}>
      <ChatAttachments images={images} files={files} artifacts={artifacts} sessionId={sessionId} />
      {!!sources?.length && (
        <div
          className="task-sources user-message-sources"
          role="group"
          aria-label={t("library.sources")}
        >
          {sources.map(({ id, name }) => (
            <span key={id} title={name}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={knowledgeIcon} />
              </svg>
              <b>{name}</b>
            </span>
          ))}
        </div>
      )}
      {(visibleText || skills.length > 0) && (
        <div className="user-message-text">
          {skills.map((skill) => (
            <UserMessageSkill key={skill.id} skill={skill} workspaceId={workspaceId} />
          ))}
          {visibleText && <MarkdownText text={visibleText} />}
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
