import { useId, type ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { ImageUp, Pencil, Trash2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import { contextMenu, type MenuPoint } from "./contextMenu";
import { ProjectImageThumb } from "./ProjectImageThumb";
import { IMAGE_MENU_ITEMS, type WellView } from "./projectImageRules";
import { useProjectImage } from "./projectImageStore";
import { projectHue, projectInitial } from "./shellNavigation";

// Project Settings' ImageWell: adds the project image, or opens Change Image… and Remove Image when there is one. The page
// owns the pick, the write, the drop and the lock; this draws the well's state.
export function ProjectImageWell({ name, root, view, dropping, menu, onMenu, onChoose, onRemove, wellRef }: {
  name: string; root: string; view: WellView; dropping: boolean;
  menu: { open: boolean; at: MenuPoint | null }; onMenu(open: boolean, at: MenuPoint | null): void;
  onChoose(): void; onRemove(): void; wellRef(node: HTMLButtonElement | null): void;
}) {
  const descriptionId = useId();
  const image = useProjectImage(root);
  if (view.kind === "static") return <ProjectImageThumb name={name} root={root} className="project-image-well is-static" />;
  const tooltip = <><span className="tip-line">{view.label}</span><span className="tip-line">{view.description}</span></>;
  const button = <button type="button" ref={wellRef} aria-label={view.label} aria-describedby={descriptionId} data-own-description=""
    className={`shell-thumbnail project-image-well ${image.kind === "initial" ? `hue-${projectHue(name)}` : "has-image"}${dropping ? " is-drop" : ""}`}
    aria-disabled={view.disabled || undefined} aria-busy={view.busy || undefined}
    onClick={() => { if (!view.disabled && !view.menu) onChoose(); }}
    // A right-click opens the menu at the pointer, as on every row with the shared menu.
    onContextMenu={event => { event.preventDefault(); if (view.menu && !view.disabled) onMenu(true, { x: event.clientX, y: event.clientY }); }}>
    {image.kind === "image" ? <img src={image.url} alt="" draggable={false} /> : image.kind === "initial" && <span className="project-image-initial" aria-hidden="true">{projectInitial(name)}</span>}
    <span className="project-image-cover" aria-hidden="true"><Pencil /></span>
    {view.busy && <span className="project-image-busy" aria-hidden="true"><span className="doan-spinner" /></span>}
  </button>;
  const description = <span className="sr-only" id={descriptionId}>{view.description}</span>;
  if (!view.menu) return <><Tooltip><TooltipTrigger asChild>{button}</TooltipTrigger><TooltipContent>{tooltip}</TooltipContent></Tooltip>{description}</>;
  const items: ReactNode = IMAGE_MENU_ITEMS.map(item => <DropdownMenu.Item key={item.action} className="doan-menu-item" onSelect={item.action === "change" ? onChoose : onRemove}>
    {item.action === "change" ? <ImageUp aria-hidden="true" /> : <Trash2 aria-hidden="true" />}{item.label}</DropdownMenu.Item>);
  return <>{contextMenu({ open: menu.open, at: menu.at, setOpen: open => onMenu(open, open ? menu.at : null), locked: view.disabled, align: "start",
    trigger: { button, tooltip, describedBy: descriptionId }, label: "Project image", className: "project-image-menu", children: items })}{description}</>;
}
