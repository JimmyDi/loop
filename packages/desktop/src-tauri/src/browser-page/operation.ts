import { submissionStatus } from "./submission-check";
import type { PageRequest } from "./types";
import { pageBarrier } from "./interaction-review";
import { pageDocument } from "./page-state";
import { failure, success, snapshotKey, baselineKey } from "./page-state";
import { readFileSelection, selectFiles } from "./file-input";
import { screenshotPoint, hoverControl, clickControl, checkInteraction } from "./pointer";
import { observeControls } from "./snapshot";
import { pressPage, pressControl } from "./keyboard";
import { resolveControl } from "./control-reference";
import { dropFiles } from "./drop-files";
import { editControl } from "./editor";
import { submitForm } from "./forms";

const runBrowserOperation = (request: PageRequest) => {
  const { operation, origin, address, reference, deltaY } = request;
  if (location.origin !== origin) return failure("Browser page changed");
  const observe = operation === "snapshot" || operation === "find";
  if (location.href !== address) {
    return observe
      ? success({ waitingFor: "same-site navigation" })
      : failure("Browser page changed");
  }
  if (observe && (!document.body || document.readyState === "loading"))
    return success({ waitingFor: "the document to become readable" });
  if (!document.body) return failure("Browser page is not ready");
  const barrier = pageBarrier();
  if (barrier) return failure(barrier);
  if (operation === "fileSelection") return readFileSelection(request);
  if (operation === "back" || operation === "forward") {
    delete pageDocument()[snapshotKey];
    delete pageDocument()[baselineKey];
    // Let the host receive the result before the page starts navigating.
    setTimeout(() => history[operation](), 0);
    return success({ requested: operation });
  }
  if (operation === "scroll" && !reference) {
    if (deltaY == null || !Number.isInteger(deltaY) || Math.abs(deltaY) > 4000)
      return failure("Invalid scroll distance");
    const before = window.scrollY;
    delete pageDocument()[snapshotKey];
    window.scrollBy({ top: deltaY, behavior: "instant" });
    return success({ performed: "scroll", scrolledY: window.scrollY - before });
  }
  if (operation === "clickAt") return screenshotPoint(request);
  if (observe) return observeControls(request);
  if (operation === "press" && !reference) {
    if (
      request.expected?.submissionCheck &&
      submissionStatus(request.expected.submissionCheck, document.activeElement) !== "ready"
    )
      return failure("Submission changed before dispatch");
    return pressPage(request);
  }

  const { control, result } = resolveControl(request);
  if (result) return result;
  if (operation === "dropFiles") return dropFiles(request, control);
  if (control.interaction === "dropzone") return failure("Use dropFiles on this drop region");
  if (operation === "setFiles" || operation === "chooseFiles") return selectFiles(request, control);
  if (control.info.file) return failure("Use setFiles or chooseFiles on this file input");
  if (operation === "scroll") {
    if (deltaY != null) return failure("Provide either a scroll target or a vertical delta");
    control.el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    control.consume();
    return success({ performed: "scroll" });
  }
  if (["click", "fill", "typeText", "press", "submit"].includes(operation)) {
    const problem = checkInteraction(request, control);
    if (problem) return problem;
  }
  if (
    request.expected?.submissionCheck &&
    submissionStatus(request.expected.submissionCheck, control.el) !== "ready"
  )
    return failure("Submission changed before dispatch");
  if (operation === "hover") return hoverControl(request, control);
  if (operation === "click") return clickControl(control);
  if (operation === "fill" || operation === "typeText") return editControl(request, control);
  if (operation === "press") return pressControl(request, control);
  if (operation === "submit") return submitForm(control, request);
  return failure("Unsupported browser operation");
};

export default runBrowserOperation;
