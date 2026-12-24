import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";

import { ComposerPlanControls } from "./ComposerPlanControls";
import { useComposerMode } from "../../hooks/useComposerMode";
import { useWorkspace } from "../../state/workspace-store";
import { isRemoteClient } from "../../lib/remote-session";
import type { ChatComposerProps } from "./chat-composer-types";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { usePrompt } from "../../hooks/usePrompt";
import { useModelSelection } from "../../hooks/useModelSelection";
import { ApiError, command } from "../../lib/api";
import { ComposerDeliveryNotice } from "./ComposerDeliveryNotice";
import { ErrorNotice } from "../ui/ErrorNotice";
import { MessageQueue } from "./MessageQueue";
import { ComposerInput } from "./ComposerInput";
import { ComposerToolbar } from "./ComposerToolbar";
import { ComposerSkills } from "./ComposerSkills";
import { ComposerModelSettings } from "./ComposerModelSettings";
import { ChatAttachments } from "./ChatAttachments";
import { useComposerAttachments } from "../../hooks/useComposerAttachments";
import { useComposerProject } from "../../hooks/useComposerProject";
import { ComposerProjectSelector } from "./ComposerProjectSelector";
import { useModels } from "../../hooks/useModels";
import { useContextCompaction } from "../../hooks/useContextCompaction";
import { ComposerCommands } from "./ComposerCommands";
import { ComposerSendButton } from "./ComposerSendButton";
import { artifactImageNotice, composerError } from "../../lib/composer-error";
import { useQueuedComposer } from "../../hooks/useQueuedComposer";
import { VoiceControls } from "./VoiceControls";
import { ComposerSubmitActions } from "./ComposerSubmitActions";
import { useVoiceComposer } from "../../hooks/useVoiceComposer";
import { useComposerHeight } from "../../hooks/useComposerHeight";
import "./ChatComposer.css";

const TaskSources = lazy(() =>
  import("../knowledge/TaskSources").then(({ TaskSources }) => ({ default: TaskSources })),
);

export const ChatComposer = ({ snapshot, connected }: ChatComposerProps) => {
  const { t } = useTranslation();
  const { sessionId } = snapshot;
  const hasSources = useWorkspace((state) => !!state.draftSources[sessionId]?.length);
  const region = useComposerHeight();
  const [focusRequest, setFocusRequest] = useState(0);
  const newSession =
    snapshot.state.messages.length === 0 && !snapshot.state.draft && !snapshot.requestId;
  const project = useComposerProject(snapshot, newSession);
  const voice = useVoiceComposer(snapshot, connected, project.hasProject);
  const prompt = usePrompt(snapshot, project.hasProject);
  const queue = useQueuedComposer(snapshot, () => setFocusRequest((request) => request + 1));
  const stopping = useAsyncAction();
  const model = useModelSelection(snapshot);
  const { permission, planning } = useComposerMode(snapshot);
  const attachments = useComposerAttachments(sessionId),
    models = useModels();
  const compact = useContextCompaction(snapshot, connected);
  const inputValue = compact.running && /^\s*\/[a-z]*\s*$/i.test(prompt.text) ? "" : prompt.text;
  const current =
    models.data?.find(
      (model) => model.provider === snapshot.model.provider && model.id === snapshot.model.id,
    ) ?? snapshot.model;
  const unsupportedImages = prompt.images.length > 0 && current.input?.includes("image") === false;
  const running = snapshot.operation === "prompt" || compact.running;
  const queueing =
    snapshot.operation === "prompt" && !!snapshot.state.queue?.length && prompt.hasContent;
  const disabled =
    !connected ||
    project.pending ||
    (snapshot.operation !== "idle" && snapshot.operation !== "prompt") ||
    snapshot.state.hasPendingSave ||
    prompt.pending ||
    compact.running ||
    prompt.uncertain ||
    queue.pending;
  const actions = [stopping, model, permission, planning, attachments];
  const blocked = disabled || actions.some((action) => action.pending);
  const control = (action: "abort" | "resume") =>
    void stopping.run(() => command("/sessions/" + sessionId + "/" + action));
  const submit = () => {
    if (blocked || voice.dictation?.active || unsupportedImages || !project.hasProject) return;
    if (queue.editing) {
      void queue.save();
      return;
    }
    const slash = prompt.text.match(/^\s*\/([a-z]*)\s*$/i);
    if (slash) {
      if ("compact".startsWith(slash[1]!.toLowerCase())) void compact.start();
      return;
    }
    if (!prompt.hasContent) return;
    setFocusRequest((request) => request + 1);
    void prompt.submit();
  };
  const error = composerError([
    ...[prompt, queue, compact, ...actions, project].map((item) => item.error),
    unsupportedImages ? new ApiError("model_images_unsupported", "", 400) : undefined,
  ]);
  return (
    <div className="composer-region" ref={region}>
      <ErrorNotice dismissible error={error} />
      <ErrorNotice informational error={artifactImageNotice(current.input, prompt.artifacts)} />
      {prompt.uncertain && (
        <ComposerDeliveryNotice
          disabled={!connected || prompt.pending}
          retry={() => void prompt.submit(true)}
        />
      )}
      <MessageQueue
        snapshot={snapshot}
        disabled={blocked}
        editingId={queue.editing?.id}
        onEdit={(id) => void queue.begin(id)}
      />
      {newSession && <ComposerProjectSelector selection={project} disabled={blocked} />}
      <form
        className="chat-composer"
        data-running={snapshot.operation === "prompt" && !queue.editing}
        data-editing={!!queue.editing}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {hasSources && !isRemoteClient() && (
          <Suspense key={sessionId} fallback={null}>
            <TaskSources session={sessionId} disabled={blocked} />
          </Suspense>
        )}
        <ChatAttachments
          images={prompt.images}
          files={prompt.files}
          artifacts={prompt.artifacts}
          draft={attachments}
          disabled={blocked}
        />
        <ComposerInput
          sessionId={sessionId}
          focusRequest={focusRequest}
          value={inputValue}
          onChange={prompt.setText}
          onSubmit={submit}
          disabled={
            !connected || project.pending || model.pending || permission.pending || queue.pending
          }
          onFiles={(files) => void attachments.add(files)}
          placeholder={t("placeholder")}
        />
        <ComposerSkills
          sessionId={sessionId}
          workspaceId={snapshot.workspaceId ?? undefined}
          text={prompt.text}
          disabled={blocked}
        />
        <ComposerCommands
          snapshot={snapshot}
          text={prompt.text}
          disabled={blocked || !!queue.editing}
          commandDisabled={compact.disabled}
          onCompact={() => void compact.start()}
        />
        <ComposerToolbar control={voice}>
          <ComposerPlanControls
            snapshot={snapshot}
            blocked={blocked}
            running={running}
            imageCount={prompt.images.length}
            fileCount={prompt.files.length}
            attachmentCount={prompt.artifacts.length}
            add={(files) => void attachments.add(files)}
            planning={planning}
            permission={permission}
          />
          <ComposerModelSettings
            snapshot={snapshot}
            disabled={disabled || running || permission.pending}
            pending={model.pending}
            error={model.error}
            select={model.change}
          />
          <ComposerSubmitActions control={voice}>
            <ComposerSendButton
              running={running && !queue.editing && !queueing}
              stopping={stopping.pending}
              disabled={blocked || !project.hasProject || unsupportedImages || !prompt.hasContent}
              resume={
                snapshot.state.canResume && !queue.editing ? { disabled: blocked } : undefined
              }
              onResume={() => control("resume")}
              onStop={() => control("abort")}
            />
          </ComposerSubmitActions>
        </ComposerToolbar>
        <VoiceControls control={voice} />
      </form>
    </div>
  );
};
