import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SideDeckChatFooter } from "./client/chat-footer-status";
import { messages } from "./client/messages";
import { runtimeStore } from "./client/runtime-store";
import { SideDeckSettingsScreen } from "./client/settings-screen";
import {
  createSideDeckFilePanelComponent,
  createSideDeckPanelComponent,
  deckParamsSchema,
} from "./client/sidedeck-panel";
import { SideDeckTimelineCard } from "./client/timeline-card";
import {
  execVirtualCliRpc,
  mutateRuntimeRpc,
  sidedeckTimelineSchema,
} from "./shared/contracts";

export default function contribute(client: PluginClientContext) {
  // Mirror local frontend state/output mutations up to the daemon Runtime Hub
  runtimeStore.setRemoteMutator((sessionKey, panelId, mutation, clientId) => {
    void client
      .rpc(mutateRuntimeRpc, { sessionKey, panelId, mutation, clientId })
      .catch(() => {});
  });

  const SideDeckPanel = createSideDeckPanelComponent(client.subscribe, client.composers);
  const SideDeckFilePanel = createSideDeckFilePanelComponent(client.subscribe, client.composers);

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

  // Virtual CLI slash command (`/deck ...`) running against the exact same daemon runtime as the AI `sidedeck` tool
  const stopSlash = client.addSlashCommand({
    name: "deck",
    context: "agent",
    description: messages.message("slashDeckDescription"),
    argumentHint: messages.message("slashDeckHint"),
    async onSubmit({ args, agent, workspace, workspaceLayout, rpc }) {
      const cmd = args.trim() || "help";
      const res = await rpc(execVirtualCliRpc, {
        workspaceDir: workspace.directory,
        workspaceId: workspace.id,
        sessionKey: `agent:${agent.id}`,
        agentId: agent.id,
        command: cmd,
        actor: "slash",
      });
      if (res.focusRequested && res.panelPath) {
        try {
          workspaceLayout.open(
            { panelId: "deck", params: { path: res.panelPath } },
            { placement: { type: "explorer" }, intent: "reveal" },
          );
          workspaceLayout.explorer.show();
        } catch {
          // ignore layout error
        }
      }
    },
  });

  // Live agent/panel operation status strip inside the chat window
  const stopChatFooter = client.addChatFooterItem({
    id: "sidedeck-activity",
    Component: SideDeckChatFooter,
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
    stopChatFooter();
    stopSlash();
    stopCommand();
    stopFilePanel();
    stopPanel();
    runtimeStore.setRemoteMutator(null);
    runtimeStore.disposeAll();
  };
}
