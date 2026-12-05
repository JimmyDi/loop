import { useSystemThemeMode } from "@openuidev/react-ui";

import { useTheme } from "../state/theme-store";

export const useOpenUiThemeMode = () => {
  const theme = useTheme((state) => state.theme);
  const systemTheme = useSystemThemeMode();
  return theme === "system" ? systemTheme : theme;
};
