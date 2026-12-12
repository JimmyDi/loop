import { lazy } from "react";

export const AddProjectDialog = lazy(() =>
  import("../components/projects/AddProjectDialog").then((module) => ({
    default: module.AddProjectDialog,
  })),
);
