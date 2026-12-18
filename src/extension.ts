import * as vscode from 'vscode';
import { LocalRepository } from './core/storage/localRepository';
import { CollectionsTreeProvider } from './vscode/collectionsTree';
import { EnvironmentsTreeProvider } from './vscode/environmentsTree';
import { HistoryTreeProvider } from './vscode/historyTree';
import { WebviewPanelManager, UiPreferencesStore } from './vscode/webviewHost';
import { EnvironmentStatusBar } from './vscode/statusBar';
import { DEFAULT_UI_PREFERENCES, UiPreferences } from './shared/types';
import { registerCommands } from './vscode/commands';
import {
  getLocalPostConfig,
  resolveStorageRoot,
  VscodeSecretStore,
} from './vscode/storagePath';

export interface LocalPostExtensionApi {
  getRepository: () => LocalRepository;
  getPanelManager: () => WebviewPanelManager;
}

export async function activate(
  context: vscode.ExtensionContext,
): Promise<LocalPostExtensionApi> {
  const secretStore = new VscodeSecretStore(context.secrets);

  const buildRepository = async (): Promise<LocalRepository> => {
    const cfg = getLocalPostConfig();
    const rootDir = resolveStorageRoot(context);
    const repo = new LocalRepository(rootDir, secretStore, {
      historyLimit: cfg.historyLimit,
      onCorruptFile: (backupPath) => {
        void vscode.window.showWarningMessage(
          `LocalPost recovered from a corrupted JSON file. Backup saved at: ${backupPath}`,
        );
      },
    });
    await repo.init();
    return repo;
  };

  let repository = await buildRepository();

  const UI_PREFS_KEY = 'localpost.uiPreferences';
  const uiPrefsStore: UiPreferencesStore = {
    get(): UiPreferences {
      const saved = context.globalState.get<Partial<UiPreferences>>(UI_PREFS_KEY);
      return { ...DEFAULT_UI_PREFERENCES, ...(saved ?? {}) };
    },
    async update(patch: Partial<UiPreferences>): Promise<UiPreferences> {
      const next: UiPreferences = { ...this.get(), ...patch };
      await context.globalState.update(UI_PREFS_KEY, next);
      return next;
    },
  };

  const panels = new WebviewPanelManager(context.extensionUri, repository, uiPrefsStore);
  const collectionsTree = new CollectionsTreeProvider(repository, () =>
    panels.reconcileMovedRequests(),
  );
  const environmentsTree = new EnvironmentsTreeProvider(repository);
  const historyTree = new HistoryTreeProvider(repository);
  const envStatusBar = new EnvironmentStatusBar(repository);

  let unsubRepo: (() => void) | undefined;
  const attachRepoListeners = (repo: LocalRepository): void => {
    unsubRepo?.();
    unsubRepo = repo.onDidChange((kind) => {
      if (kind === 'collections' || kind === 'all') collectionsTree.refresh();
      if (kind === 'environments' || kind === 'all') {
        environmentsTree.refresh();
        void envStatusBar.refresh();
      }
      if (kind === 'history' || kind === 'all') historyTree.refresh();
      void panels.broadcastSyncState();
    });
  };
  attachRepoListeners(repository);

  const rebindRepository = async (): Promise<void> => {
    repository = await buildRepository();
    attachRepoListeners(repository);
    collectionsTree.setRepository(repository);
    environmentsTree.setRepository(repository);
    historyTree.setRepository(repository);
    envStatusBar.setRepository(repository);
    panels.setRepository(repository);
  };

  const collectionsView = vscode.window.createTreeView('localpost.collections', {
    treeDataProvider: collectionsTree,
    dragAndDropController: collectionsTree,
    showCollapseAll: true,
  });

  context.subscriptions.push(
    collectionsView,
    vscode.window.registerTreeDataProvider('localpost.environments', environmentsTree),
    vscode.window.registerTreeDataProvider('localpost.history', historyTree),
    envStatusBar,
    panels,
    { dispose: () => unsubRepo?.() },
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void rebindRepository();
    }),
    vscode.workspace.onDidChangeConfiguration((ev) => {
      if (
        ev.affectsConfiguration('localpost.storageMode') ||
        ev.affectsConfiguration('localpost.historyLimit')
      ) {
        void rebindRepository();
      }
    }),
  );

  registerCommands(context, {
    getRepository: () => repository,
    panels,
    collectionsTree,
    environmentsTree,
    historyTree,
  });

  return {
    getRepository: () => repository,
    getPanelManager: () => panels,
  };
}

export function deactivate(): void {
  // Cleanup handled by context.subscriptions
}
