import { artifactType } from "../../shared/artifacts";
import type { ArtifactRef } from "../../shared/artifacts";
import { ApiError } from "./api";

export const composerError = (errors: unknown[]): unknown =>
  errors.find((error) => error !== undefined);

export const composerBlocked = (...states: boolean[]): boolean => states.some(Boolean);

export const artifactImageNotice = (
  input: readonly string[] | undefined,
  artifacts: ArtifactRef[],
) =>
  input?.includes("image") === false && artifacts.some(({ name }) => artifactType(name) === "image")
    ? new ApiError("artifact_images_reference_only", "", 400)
    : undefined;
