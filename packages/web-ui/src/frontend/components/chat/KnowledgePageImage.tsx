import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { taskPagePreview } from "../../lib/task-sources";
import { ErrorNotice } from "../ui/ErrorNotice";
import "./KnowledgePageImage.css";

export const KnowledgePageImage = ({
  sessionId,
  link,
  page,
  visible,
}: {
  sessionId: string;
  link: string;
  page: number;
  visible: boolean;
}) => {
  const { t } = useTranslation();
  const original = useQuery({ ...taskPagePreview(sessionId, link, page), enabled: visible });
  return original.isError ? (
    <ErrorNotice error={original.error} />
  ) : original.data ? (
    <img
      key={page}
      className="knowledge-original"
      alt={t("projectFiles.page", { number: page })}
      src={"data:image/jpeg;base64," + original.data.data}
    />
  ) : (
    <p role="status">{t("loading")}</p>
  );
};
