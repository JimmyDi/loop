import { command } from "../../lib/api";
import { readTextFile } from "../../lib/read-text-file";

export const upload = async (file: File, maxDocumentBytes: number) => {
  if (file.size > maxDocumentBytes) throw new Error("format");
  if (file.name.toLowerCase().endsWith(".docx")) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]!);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return command("/knowledge", { action: "word", name: file.name, data });
  }
  return command("/knowledge", { action: "create", ...(await readTextFile(file)) });
};
