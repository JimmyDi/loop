export type Section = {
  title: string;
  level: number;
  line?: number;
  page?: number;
};

export type Structure = {
  kind: "page" | "slide" | "sheet" | "heading";
  sections: Section[];
  bookmarks?: Section[];
  originalPdf?: boolean;
  blocks?: {
    line: number;
    x: number;
    y: number;
    width: number;
    height: number;
    confidence?: number;
  }[];
};

export const countLines = (body: string) => {
  let count = 1;
  for (let i = body.indexOf("\n"); i !== -1; i = body.indexOf("\n", i + 1)) count++;
  return count;
};

// Previous imports kept page, slide and sheet labels in the extracted text.
export const inferStructure = (name: string, body: string, unit: string): Structure => {
  const extension = name.toLowerCase().split(".").at(-1) ?? "";
  const formats: Record<string, Structure["kind"]> = { pdf: "page", pptx: "slide", xlsx: "sheet" };
  const kind =
    unit === "paragraph" || !Object.hasOwn(formats, extension) ? "heading" : formats[extension]!;
  const sections: Section[] = [];
  if (
    kind === "heading" &&
    unit !== "paragraph" &&
    name.includes(".") &&
    !["md", "markdown", "mdx", "txt", "text"].includes(extension)
  )
    return { kind, sections };
  let line = 0;
  let fence = "";
  for (const match of body.matchAll(/(?:^|(?<=\n))[^\n]*/g)) {
    line++;
    const text = match[0].trimEnd();
    if (kind === "heading") {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
      if (marker && !fence) fence = marker;
      else if (marker?.startsWith(fence) && !text.trim().slice(marker.length)) fence = "";
      if (fence) continue;
      const heading = /^ {0,3}(#{1,6})\s+(.+)$/.exec(text);
      if (heading) sections.push({ title: heading[2]!.trim(), level: heading[1]!.length, line });
    } else if (kind === "sheet" && text.startsWith("Sheet: ")) {
      sections.push({ title: text.slice(7), level: 1, line });
    } else if (kind !== "sheet") {
      const number = (kind === "page" ? /^Page (\d+)$/ : /^Slide (\d+)$/).exec(text)?.[1];
      if (number && Number(number) > (sections.at(-1)?.page ?? 0))
        sections.push({ title: text, level: 1, line, page: Number(number) });
    }
  }
  return { kind, sections };
};
