import { createContext } from "react";

import type { PanelTab } from "../state/panel-tabs-store";

export const MapPanelContext = createContext<((tab: PanelTab) => void) | undefined>(undefined);
