import { useTranslation } from "react-i18next";

import type { VoiceResourceInfoProps } from "./voice-resource-info-types";
import { ResourceInfo } from "./ResourceInfo";
import { VoiceResourceList } from "./VoiceResourceList";
import "./VoiceResourceInfo.css";

export const VoiceResourceInfo = ({ component, statusText, error }: VoiceResourceInfoProps) => {
  const { t } = useTranslation();
  return (
    <ResourceInfo
      label={component.name + ": " + t("voice.resourceDetails")}
      openOnHover
      panelClassName="voice-resource-info-panel"
    >
      <VoiceResourceList components={[component]} statusText={statusText} />
      {error && <span className="voice-resource-info-error">{error}</span>}
    </ResourceInfo>
  );
};
