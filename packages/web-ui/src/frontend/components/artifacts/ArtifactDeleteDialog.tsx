import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { Modal } from "../ui/Modal";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./ArtifactDeleteDialog.css";

export const ArtifactDeleteDialog = ({
  name,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  name: string;
  pending: boolean;
  error: unknown;
  onClose(): void;
  onConfirm(): void;
}) => {
  const { t } = useTranslation();
  return createPortal(
    <Modal
      title={t("artifacts.delete")}
      closeLabel={t("close")}
      closeDisabled={pending}
      className="artifact-delete-dialog"
      onClose={onClose}
    >
      <p>{t("artifacts.deleteDescription", { name })}</p>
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
