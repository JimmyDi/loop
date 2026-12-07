export const createProjectDragPreview = (heading: HTMLDivElement) => {
  const title = heading.querySelector<HTMLButtonElement>(".project-toggle");
  if (!title) return;

  const preview = heading.ownerDocument.createElement("div");
  preview.className = "project-drag-preview";
  preview.inert = true;
  preview.setAttribute("aria-hidden", "true");
  preview.style.maxWidth = heading.offsetWidth + "px";
  preview.append(title.cloneNode(true));
  heading.ownerDocument.body.append(preview);
  return preview;
};
