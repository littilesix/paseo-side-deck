import type { PluginClientContext } from "@getpaseo/plugin/client";
import { messages } from "./client/messages";
import { runtimeStore } from "./client/runtime-store";
import { SideDeckSettingsScreen } from "./client/settings-screen";
import {
  createSideDeckFilePanelComponent,
  createSideDeckPanelComponent,
  deckParamsSchema,
} from "./client/sidedeck-panel";
import { SideDeckTimelineCard } from "./client/timeline-card";
import { sidedeckTimelineSchema } from "./shared/contracts";

export default function contribute(client: PluginClientContext) {
  const SideDeckPanel = createSideDeckPanelComponent(client.subscribe);
  const SideDeckFilePanel = createSideDeckFilePanelComponent(client.subscribe);

  // Explorer-only workspace deck (auto-discovers project + global *.panel files)
  const stopPanel = client.addWorkspacePanel({
    id: "deck",
    title: messages.message("pluginTitle"),
    icon: "LayoutGrid",
    locations: ["explorer"],
    minWidth: 300,
    params: deckParamsSchema,
    Component: SideDeckPanel,
  });

  // File handler strictly for `.panel` extension (never touches `.md`),
  // auto-docking into the Explorer sidebar so `.panel` views always live in the sidebar
  const stopFilePanel = client.addFilePanel({
    id: "panel-file",
    title: messages.message("pluginTitle"),
    icon: "LayoutGrid",
    files: { extensions: ["panel"] },
    minWidth: 300,
    Component: SideDeckFilePanel,
  });

  const stopCommand = client.addCommandCenterItem({
    id: "open-sidedeck",
    title: messages.message("openSideDeck"),
    icon: "LayoutGrid",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open(
        { panelId: "deck" },
        { placement: { type: "explorer" }, intent: "reveal" },
      );
      workspaceLayout.explorer.show();
    },
  });

  const stopTimeline = client.addTimelineRenderer({
    kind: "sidedeck-entry",
    version: 1,
    schema: sidedeckTimelineSchema,
    Component: SideDeckTimelineCard,
  });

  const stopSettings = client.addSettingsScreen({
    id: "general",
    title: messages.message("settingsTitle"),
    icon: "LayoutGrid",
    Component: SideDeckSettingsScreen,
  });

  return () => {
    stopSettings();
    stopTimeline();
    stopCommand();
    stopFilePanel();
    stopPanel();
    runtimeStore.disposeAll();
  };
}
