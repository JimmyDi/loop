export const environment =
  import.meta.env.LOOP_ENVIRONMENT === "local-dev" ? "local-dev" : "production";

export const isMacOS = (): boolean =>
  typeof window !== "undefined" && /^Mac/.test(window.navigator.platform);
