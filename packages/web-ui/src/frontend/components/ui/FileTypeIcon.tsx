import type { ArtifactType } from "../../../shared/artifacts";
import "./FileTypeIcon.css";

type IconType = ArtifactType | "word";

const typeGlyphs: Record<IconType, string> = {
  word: "M6 8l3 8 3-7 3 7 3-8",
  document: "M7 8h10M7 12h10M7 16h10",
  spreadsheet: "M7 8h10v8H7zM7 12h10M12 8v8",
  presentation: "M7 8h10v6H7zM12 14v3m-2 0h4",
  pdf: "M9 10v5m0-5h2a1.5 1.5 0 0 1 0 3H9m5 2h2m-2-5h2",
  image: "M5 17l4-5 3 3 3-5 4 7zM8 8h.1",
  video: "m10 8 6 4-6 4z",
  audio: "M7 10v4m3-6v8m4-10v12m3-8v4",
  website: "M7 8h10v8H7zM7 11h10",
  markdown: "M7 15V9l3 3 3-3v6m4-6v6m-2-2 2 2 2-2",
  code: "m9 9-3 3 3 3m6-6 3 3-3 3",
  file: "M8 8h8M8 12h6",
};

export const FileTypeIcon = ({ type }: { type: IconType }) => (
  <svg
    className="file-type-icon"
    data-type={type}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="2.5" width="18" height="19" rx="1.5" strokeOpacity=".6" />
    <path d={typeGlyphs[type]} fill={type === "image" ? "currentColor" : undefined} />
  </svg>
);
