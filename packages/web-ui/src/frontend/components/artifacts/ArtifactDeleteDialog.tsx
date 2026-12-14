import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { Modal } from "../ui/Modal";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./ArtifactDeleteDialog.css";

export const ArtifactDeleteDialog = ({
  names,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  names: string[];
  pending: boolean;
  error: unknown;
  onClose(): void;
  onConfirm(): void;
}) => {
  const { t } = useTranslation();
  const multiple = names.length > 1;
  return createPortal(
    <Modal
      title={t(multiple ? "artifacts.deleteSelected" : "artifacts.delete")}
      closeLabel={t("close")}
      closeDisabled={pending}
      className="artifact-delete-dialog"
      onClose={onClose}
    >
      <p>
        {multiple
          ? t("artifacts.deleteSelectedDescription", { count: names.length })
          : t("artifacts.deleteDescription", { name: names[0] })}
      </p>
      <ErrorNotice error={error} />
      <footer>
        <ActionButton autoFocus className="ghost" disabled={pending} onClick={onClose}>
          {t("cancel")}
        </ActionButton>
        <ActionButton disabled={pending} onClick={onConfirm}>
          {t("delete")}
        </ActionButton>
      </footer>
    </Modal>,
    document.body,
  );
};
