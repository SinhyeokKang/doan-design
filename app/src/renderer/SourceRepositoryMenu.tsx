import { Check, GitBranch } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { ReactElement } from "react";
import type { SourceRepository } from "../main/onboarding/repository";

export function SourceRepositoryMenu({ repositories, selected, choose, trigger, open, onOpenChange, container }: {
  repositories: readonly SourceRepository[]; selected?: string | null | undefined; choose(remote: string): void;
  trigger: ReactElement; open?: boolean; onOpenChange?(open: boolean): void; container?: HTMLElement | undefined;
}) {
  return <DropdownMenu.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
    <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
    <DropdownMenu.Portal {...(container ? { container } : {})}>
      <DropdownMenu.Content className="doan-floating doan-menu" aria-label="Source repository" aria-labelledby={undefined} align="end" sideOffset={4} collisionPadding={8}>
        <DropdownMenu.RadioGroup value={selected ?? ""}>
          {repositories.map(({ remote, names }) => <DropdownMenu.RadioItem key={remote} value={remote} className="doan-menu-item model-item unset-item remote-item"
            textValue={remote} onSelect={() => choose(remote)}>
            <GitBranch aria-hidden="true" />
            <span className="unset-copy"><span className="model-name">{remote}</span><span className="sub">{names.join(", ")}</span></span>
            <span className="check-slot"><DropdownMenu.ItemIndicator asChild><Check className="check" aria-hidden="true" /></DropdownMenu.ItemIndicator></span>
          </DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
