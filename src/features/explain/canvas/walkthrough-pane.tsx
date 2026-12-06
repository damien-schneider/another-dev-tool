import { Text } from "@ctrl-ui/react/ui/typography";
import { Map as MapIcon, X } from "lucide-react";

import { IconButton } from "@/shared/components/icon-button";
import { WalkthroughMap, type WalkthroughMapProps } from "./walkthrough-map";

/** The map beside the conversation, in the slot the source pane uses. */
export function WalkthroughPane(props: WalkthroughMapProps) {
  return (
    <aside
      aria-label="Walkthrough map"
      className="border-border flex h-full min-h-0 w-[min(64rem,58%)] shrink-0 flex-col border-l"
    >
      <div
        className="border-border flex h-(--titlebar-height) shrink-0 items-center gap-2 border-b ps-4 pe-2"
        data-tauri-drag-region="deep"
      >
        <MapIcon
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0"
        />
        <Text className="min-w-0 flex-1 truncate" size="label" weight="medium">
          Walkthrough
        </Text>
        <IconButton label="Close map" onClick={props.onClose}>
          <X />
        </IconButton>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <WalkthroughMap {...props} />
      </div>
    </aside>
  );
}
