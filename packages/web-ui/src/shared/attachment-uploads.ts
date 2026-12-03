export const UPLOAD_EXTENSIONS = [".docx", ".zip"];
export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

export const isUploadName = (name: string) =>
  name.length <= 255 &&
  !/[\x00-\x1f\x7f/\\]/.test(name) &&
  UPLOAD_EXTENSIONS.some(
    (extension) => name.length > extension.length && name.toLowerCase().endsWith(extension),
  );

export const uploadHref = (sessionId: string, uploadId?: string) =>
  "/api/sessions/" + sessionId + "/attachment-uploads" + (uploadId ? "/" + uploadId : "");
