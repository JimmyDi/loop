import { sep } from "node:path";

import { canonicalPath } from "./paths";
import { PermissionError } from "./permission-error";

const rejectCredentialPath = (path: string): void => {
  if (path.split(sep).some((part) => [".ssh", ".aws"].includes(part.toLowerCase()))) {
    throw new PermissionError("Reading SSH or AWS credential paths is restricted");
  }
};

export const checkRestrictedReadPath = async (path: string): Promise<string> => {
  rejectCredentialPath(path);
  const target = await canonicalPath(path);
  rejectCredentialPath(target);
  return target;
};
