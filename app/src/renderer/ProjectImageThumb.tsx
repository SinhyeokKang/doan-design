import { useProjectImage } from "./projectImageStore";
import { projectHue, projectInitial } from "./shellNavigation";

// A registered project's thumbnail: its image when the project has one, else the hue and initial. One `.shell-thumbnail`
// either way, so each surface's size, corner and hover rules hold. root: a stored folder of the project.
export function ProjectImageThumb({ name, root, className }: { name: string; root: string | undefined; className?: string }) {
  const view = useProjectImage(root);
  const extra = className ? ` ${className}` : "";
  if (view.kind === "initial") return <span className={`shell-thumbnail hue-${projectHue(name)}${extra}`} aria-hidden="true">{projectInitial(name)}</span>;
  return <span className={`shell-thumbnail has-image${extra}`} aria-hidden="true">{view.kind === "image" && <img src={view.url} alt="" draggable={false} />}</span>;
}
