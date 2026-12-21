import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModelSetup } from "./ModelSetup";
import { Modal } from "../ui/Modal";
import type { useLibrary, Editor } from "./useLibrary";
import "./DocumentDialog.css";

export const DocumentDialog = ({
  library: lib,
  editor,
}: {
  library: ReturnType<typeof useLibrary>;
  editor: Editor;
}) => {
  const { t } = useTranslation();
  const { action, ids } = editor;
  const [name, setName] = useState(editor.name ?? "");
  const [text, setText] = useState("");
  const [source, setSource] = useState(false);
  const editing = action === "create" || action === "rename";
  return (
    <Modal
      className="library-dialog"
      title={action === "open" ? name : t("library." + action)}
      closeLabel={t("close")}
      closeDisabled={lib.busy}
      onClose={lib.close}
    >
      {lib.message && <p role="alert">{lib.message}</p>}
      {action === "open" && (
        <>
          <pre>{editor.text}</pre>
          <footer>
            <button
              type="button"
              className="primary"
              onClick={() => lib.start("attach", ids, name)}
            >
              {t("library.attach")}
            </button>
          </footer>
        </>
      )}
      {action === "attach" && (
        <>
          <strong>{name || t("library.selected", { count: ids.length })}</strong>
          <div className="library-mode">
            {[false, true].map((choice) => (
              <label key={String(choice)}>
                <input
                  type="radio"
                  name="mode"
                  checked={choice === source}
                  disabled={lib.busy}
                  onChange={() => setSource(choice)}
                />
                {t(choice ? "library.source" : "library.attachment")}
              </label>
            ))}
          </div>
          <p>{t(source ? "library.sourceNote" : "library.note")}</p>
          {source && lib.models && !lib.models.installed && (
            <ModelSetup status={lib.models} manage={lib.manage} inline />
          )}
          <footer>
            {lib.active && (
              <button
                type="button"
                disabled={lib.busy || (source && !lib.models?.installed)}
                onClick={() => lib.submit(undefined, undefined, false, source)}
              >
                {t("library.current")}
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={lib.busy || (source && !lib.models?.installed)}
              onClick={() => lib.submit(undefined, undefined, true, source)}
            >
              {t("library.newTask")}
            </button>
          </footer>
        </>
      )}
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            lib.submit(name.trim(), text);
          }}
        >
          <label>
            {t("library.title")}
            <input
              required
              maxLength={lib.limits?.nameCharacters}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {action === "create" && (
            <label>
              {t("library.content")}
              <textarea required rows={9} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
          )}
          <footer>
            <button type="button" onClick={lib.close} disabled={lib.busy}>
              {t("cancel")}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={lib.busy || !name.trim() || (action === "create" && !text.trim())}
            >
              {t("library.save")}
            </button>
          </footer>
        </form>
      )}
      {(action === "remove" || action === "forget") && (
        <>
          <p>
            {action === "remove"
              ? t("library.confirm", { count: ids.length })
              : t("library.forgetConfirm")}
          </p>
          <footer>
            <button type="button" onClick={lib.close} disabled={lib.busy}>
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={lib.busy}
              className="primary"
              onClick={() => lib.submit()}
            >
              {t("library." + action)}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
};
