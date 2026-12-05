import { ThemeProvider } from "@openuidev/react-ui";

import { useOpenUiThemeMode } from "../../hooks/useOpenUiThemeMode";
import type { RouteMapData } from "../../lib/workspace-tab-content";
import MapView from "./MapView";
import "@openuidev/react-ui/layered/styles/index.css";
import "./MapContentPanel.css";

export const MapContentPanel = ({ map }: { map: RouteMapData }) => {
  const themeMode = useOpenUiThemeMode();
  return (
    <ThemeProvider mode={themeMode} cssSelector=".map-content-panel">
      <div className="loop-openui map-content-panel">
        <MapView {...map} inPanel />
      </div>
    </ThemeProvider>
  );
};
