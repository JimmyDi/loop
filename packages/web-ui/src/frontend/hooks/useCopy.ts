import { useEffect, useRef, useState } from "react";

export type CopyText = string | (() => Promise<string>);

export const useCopy = (cooldownMs?: number) => {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<"copy" | "copied" | "copyFailed">("copy");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async (text: CopyText, html?: string) => {
    if (cooldownMs && (pending || status === "copied")) return;
    if (cooldownMs) setPending(true);
    clearTimeout(timer.current);

    try {
      if (typeof text === "function") {
        // WebKit needs the clipboard write to start within the original click.
        if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
          const content = text().then((value) => new Blob([value], { type: "text/plain" }));
          await navigator.clipboard.write([new ClipboardItem({ "text/plain": content })]);
        } else {
          const value = await text();
          await navigator.clipboard.writeText(value);
        }
      } else if (html && typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/plain": new Blob([text], { type: "text/plain" }),
              "text/html": new Blob([html], { type: "text/html" }),
            }),
          ]);
        } catch {
          await navigator.clipboard.writeText(text);
        }
      } else await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("copyFailed");
    } finally {
      if (cooldownMs) setPending(false);
    }

    timer.current = setTimeout(() => setStatus("copy"), cooldownMs ?? 1600);
  };

  return { status, copy, pending };
};
