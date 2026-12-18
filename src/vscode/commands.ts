import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { ApiRequest, CollectionItem, createDefaultRequest } from '../shared/types';
import { LocalRepository } from '../core/storage/localRepository';
import { isCurlCommand, parseCurlCommand } from '../core/importExport/curlParser';
import { generateCodeSnippet } from '../core/importExport/codeGenerator';
import {
  exportPostmanCollection,
  exportPostmanEnvironment,
  importPostmanCollection,
  importPostmanEnvironment,
} from '../core/importExport/postmanCodec';
import { CollectionTreeNode, CollectionsTreeProvider } from './collectionsTree';
import { EnvironmentTreeNode, EnvironmentsTreeProvider } from './environmentsTree';
import { HistoryTreeNode, HistoryTreeProvider } from './historyTree';
import { WebviewPanelManager } from './webviewHost';
import { getLocalPostConfig } from './storagePath';

export interface CommandDependencies {
  getRepository: () => LocalRepository;
  panels: WebviewPanelManager;
  collectionsTree: CollectionsTreeProvider;
  environmentsTree: EnvironmentsTreeProvider;
  historyTree: HistoryTreeProvider;
}

export function registerCommands(
  context: vscode.ExtensionContext,
  deps: CommandDependencies,
): void {
  const register = (id: string, fn: (...args: unknown[]) => unknown): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  };

  register('localpost.newRequest', async () => {
    const cfg = getLocalPostConfig();
    const req = createDefaultRequest(crypto.randomUUID(), 'New Request');
    req.settings.timeoutMs = cfg.defaultTimeoutMs;
    await deps.panels.openRequestPanel(req);
  });

  register('localpost.newCollection', async () => {
    const name = await vscode.window.showInputBox({
      prompt: 'Collection name',
      placeHolder: 'e.g. Payments API',
      validateInput: (v) => (v.trim() ? undefined : 'Name cannot be empty'),
    });
    if (!name) return;
    await deps.getRepository().createCollection(name);
  });

  register('localpost.newFolder', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode || (treeNode.kind !== 'collection' && treeNode.kind !== 'folder')) return;

    const name = await vscode.window.showInputBox({
      prompt: 'Folder name',
      placeHolder: 'e.g. Users',
      validateInput: (v) => (v.trim() ? undefined : 'Name cannot be empty'),
    });
    if (!name) return;

    const collectionId =
      treeNode.kind === 'collection' ? treeNode.collection.id : treeNode.collectionId;
    const parentFolderId = treeNode.kind === 'folder' ? treeNode.folder.id : undefined;
    await deps.getRepository().createFolder(collectionId, name, parentFolderId);
  });

  register('localpost.newRequestInContainer', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode || (treeNode.kind !== 'collection' && treeNode.kind !== 'folder')) return;

    const collectionId =
      treeNode.kind === 'collection' ? treeNode.collection.id : treeNode.collectionId;
    const folderId = treeNode.kind === 'folder' ? treeNode.folder.id : undefined;

    const cfg = getLocalPostConfig();
    const req = createDefaultRequest(crypto.randomUUID(), 'New Request');
    req.settings.timeoutMs = cfg.defaultTimeoutMs;
    req.auth = { type: 'inherit' };

    const repo = deps.getRepository();
    await repo.saveRequestToCollection(collectionId, req, folderId);
    const col = await repo.getCollection(collectionId);
    const found = col ? repo.findRequest(col, req.id) : undefined;

    await deps.panels.openRequestPanel(req, {
      collectionId,
      folderId,
      requestItemId: req.id,
      collectionName: col?.name,
      inheritedAuth: found?.inheritedAuth,
    });
  });

  register('localpost.openRequest', async (node?: unknown) => {
    const repo = deps.getRepository();
    const maybeCol = node as CollectionTreeNode | undefined;
    if (maybeCol && maybeCol.kind === 'request') {
      const col = await repo.getCollection(maybeCol.collectionId);
      const found = col ? repo.findRequest(col, maybeCol.request.id) : undefined;
      await deps.panels.openRequestPanel(found?.request ?? maybeCol.request, {
        collectionId: maybeCol.collectionId,
        folderId: found?.folderId ?? maybeCol.folderId,
        requestItemId: maybeCol.request.id,
        collectionName: col?.name,
        inheritedAuth: found?.inheritedAuth,
      });
      return;
    }

    const maybeHist = node as HistoryTreeNode | undefined;
    if (maybeHist && maybeHist.kind === 'history') {
      const snapshot: ApiRequest = {
        ...structuredClone(maybeHist.entry.request),
        id: crypto.randomUUID(),
      };
      await deps.panels.openRequestPanel(snapshot);
    }
  });

  register('localpost.renameItem', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode) return;
    const repo = deps.getRepository();

    if (treeNode.kind === 'collection') {
      const name = await vscode.window.showInputBox({
        prompt: 'Rename collection',
        value: treeNode.collection.name,
      });
      if (name?.trim()) await repo.renameCollection(treeNode.collection.id, name);
    } else if (treeNode.kind === 'folder') {
      const name = await vscode.window.showInputBox({
        prompt: 'Rename folder',
        value: treeNode.folder.name,
      });
      if (name?.trim()) await repo.renameFolder(treeNode.collectionId, treeNode.folder.id, name);
    } else if (treeNode.kind === 'request') {
      const name = await vscode.window.showInputBox({
        prompt: 'Rename request',
        value: treeNode.request.name,
      });
      if (name?.trim()) await repo.renameRequest(treeNode.collectionId, treeNode.request.id, name);
    }
  });

  register('localpost.duplicateItem', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode) return;
    const repo = deps.getRepository();

    if (treeNode.kind === 'collection') {
      await repo.duplicateCollection(treeNode.collection.id);
    } else if (treeNode.kind === 'folder') {
      await repo.duplicateFolder(treeNode.collectionId, treeNode.folder.id);
    } else if (treeNode.kind === 'request') {
      await repo.duplicateRequest(treeNode.collectionId, treeNode.request.id);
    }
  });

  register('localpost.deleteItem', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode) return;
    const repo = deps.getRepository();

    const label =
      treeNode.kind === 'collection'
        ? `collection "${treeNode.collection.name}"`
        : treeNode.kind === 'folder'
          ? `folder "${treeNode.folder.name}"`
          : `request "${treeNode.request.name}"`;

    const choice = await vscode.window.showWarningMessage(
      `Delete ${label}?`,
      { modal: true },
      'Delete',
    );
    if (choice !== 'Delete') return;

    if (treeNode.kind === 'collection') {
      await repo.deleteCollection(treeNode.collection.id);
    } else if (treeNode.kind === 'folder') {
      await repo.deleteItem(treeNode.collectionId, treeNode.folder.id);
    } else if (treeNode.kind === 'request') {
      await repo.deleteItem(treeNode.collectionId, treeNode.request.id);
    }
  });

  register('localpost.copyAsCurl', async (node?: unknown) => {
    const repo = deps.getRepository();
    let request: ApiRequest | undefined;
    let collectionId: string | undefined;

    const maybeCol = node as CollectionTreeNode | undefined;
    const maybeHist = node as HistoryTreeNode | undefined;

    if (maybeCol && maybeCol.kind === 'request') {
      request = maybeCol.request;
      collectionId = maybeCol.collectionId;
    } else if (maybeHist && maybeHist.kind === 'history') {
      request = maybeHist.entry.request;
      collectionId = maybeHist.entry.collectionId;
    }

    if (!request) return;

    const [activeEnv, globals, col] = await Promise.all([
      repo.getActiveEnvironment(),
      repo.getGlobals(),
      collectionId ? repo.getCollection(collectionId) : Promise.resolve(undefined),
    ]);
    const found = col ? repo.findRequest(col, request.id) : undefined;

    const curl = generateCodeSnippet(request, 'curl', {
      resolveVariables: true,
      scopes: {
        globals,
        collection: col?.variables ?? [],
        environment: activeEnv?.variables ?? [],
      },
      inheritedAuth: found?.inheritedAuth,
    });

    await vscode.env.clipboard.writeText(curl);
    void vscode.window.showInformationMessage(`Copied "${request.name}" as cURL to clipboard.`);
    return curl;
  });

  register('localpost.importCurl', async (directCurl?: unknown) => {
    let rawCurl = typeof directCurl === 'string' ? directCurl : '';
    if (!rawCurl) {
      const clip = await vscode.env.clipboard.readText();
      const prefill = isCurlCommand(clip) ? clip : '';
      const input = await vscode.window.showInputBox({
        prompt: 'Paste a cURL command (tip: you can also paste cURL directly into the URL bar)',
        value: prefill,
        placeHolder: "curl -X POST 'https://api.example.com/items' -H 'Content-Type: application/json' -d '{}'",
      });
      if (!input) return;
      rawCurl = input;
    }

    try {
      const parsed = parseCurlCommand(rawCurl);
      await deps.panels.openRequestPanel(parsed);
      return parsed;
    } catch (err: unknown) {
      void vscode.window.showErrorMessage(
        err instanceof Error ? err.message : 'Failed to parse cURL command',
      );
      return undefined;
    }
  });

  register('localpost.importPostman', async (filePathArg?: unknown) => {
    let targetPath = typeof filePathArg === 'string' ? filePathArg : undefined;
    if (!targetPath) {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectMany: false,
        filters: { 'Postman JSON': ['json'] },
        openLabel: 'Import Postman JSON',
      });
      if (!picked || !picked[0]) return;
      targetPath = picked[0].fsPath;
    }

    try {
      const rawText = await fs.readFile(targetPath, 'utf8');
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const repo = deps.getRepository();

      if (
        parsed._postman_variable_scope === 'environment' ||
        (Array.isArray(parsed.values) && !Array.isArray(parsed.item))
      ) {
        const env = importPostmanEnvironment(parsed);
        await repo.saveEnvironment(env);
        void vscode.window.showInformationMessage(`Imported environment "${env.name}" locally.`);
        return env;
      }

      const col = importPostmanCollection(parsed);
      await repo.saveCollection(col);
      void vscode.window.showInformationMessage(`Imported collection "${col.name}" locally.`);
      return col;
    } catch (err: unknown) {
      void vscode.window.showErrorMessage(
        `Failed to import Postman JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  });

  register('localpost.exportPostmanCollection', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode || treeNode.kind !== 'collection') return;

    const col = await deps.getRepository().getCollection(treeNode.collection.id);
    if (!col) return;

    const safeFile = col.name.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase() || 'collection';
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`${safeFile}.postman_collection.json`),
      filters: { 'Postman Collection JSON': ['json'] },
    });
    if (!uri) return;

    const exported = exportPostmanCollection(col);
    await fs.writeFile(uri.fsPath, JSON.stringify(exported, null, 2) + '\n', 'utf8');
    void vscode.window.showInformationMessage(
      `Exported "${col.name}" to ${path.basename(uri.fsPath)}.`,
    );
  });

  register('localpost.runCollection', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (!treeNode || (treeNode.kind !== 'collection' && treeNode.kind !== 'folder')) return;

    const collectionId =
      treeNode.kind === 'collection' ? treeNode.collection.id : treeNode.collectionId;
    const folderId = treeNode.kind === 'folder' ? treeNode.folder.id : undefined;
    await deps.panels.openRunnerPanel(collectionId, folderId);
  });

  register('localpost.newEnvironment', async () => {
    const name = await vscode.window.showInputBox({
      prompt: 'Environment name',
      placeHolder: 'e.g. Local Dev, Staging, Production',
      validateInput: (v) => (v.trim() ? undefined : 'Name cannot be empty'),
    });
    if (!name) return;
    const env = await deps.getRepository().createEnvironment(name);
    await deps.panels.openEnvironmentPanel(env.id);
  });

  register('localpost.manageEnvironments', async () => {
    const activeId = await deps.getRepository().getActiveEnvironmentId();
    await deps.panels.openEnvironmentPanel(activeId ?? 'globals');
  });

  register('localpost.setActiveEnvironment', async (node?: unknown) => {
    const envNode = node as EnvironmentTreeNode | undefined;
    if (!envNode || envNode.kind !== 'environment') return;
    await deps.getRepository().setActiveEnvironmentId(envNode.environment.id);
  });

  register('localpost.editEnvironment', async (node?: unknown) => {
    const envNode = node as EnvironmentTreeNode | undefined;
    if (!envNode) {
      await deps.panels.openEnvironmentPanel('globals');
      return;
    }
    if (envNode.kind === 'globals') {
      await deps.panels.openEnvironmentPanel('globals');
    } else {
      await deps.panels.openEnvironmentPanel(envNode.environment.id);
    }
  });

  register('localpost.duplicateEnvironment', async (node?: unknown) => {
    const envNode = node as EnvironmentTreeNode | undefined;
    if (!envNode || envNode.kind !== 'environment') return;
    await deps.getRepository().duplicateEnvironment(envNode.environment.id);
  });

  register('localpost.deleteEnvironment', async (node?: unknown) => {
    const envNode = node as EnvironmentTreeNode | undefined;
    if (!envNode || envNode.kind !== 'environment') return;

    const choice = await vscode.window.showWarningMessage(
      `Delete environment "${envNode.environment.name}"?`,
      { modal: true },
      'Delete',
    );
    if (choice !== 'Delete') return;
    await deps.getRepository().deleteEnvironment(envNode.environment.id);
  });

  register('localpost.exportEnvironment', async (node?: unknown) => {
    const envNode = node as EnvironmentTreeNode | undefined;
    if (!envNode || envNode.kind !== 'environment') return;
    const env = await deps.getRepository().getEnvironment(envNode.environment.id);
    if (!env) return;

    let includeSecrets = false;
    if (env.variables.some((v) => v.secret && v.value)) {
      const answer = await vscode.window.showQuickPick(
        [
          { label: 'Exclude secret values (Recommended)', value: false },
          { label: 'Include plaintext secret values', value: true },
        ],
        { placeHolder: 'This environment has secret variables. How should they be exported?' },
      );
      if (!answer) return;
      includeSecrets = answer.value;
    }

    const safeFile = env.name.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase() || 'environment';
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`${safeFile}.postman_environment.json`),
      filters: { 'Postman Environment JSON': ['json'] },
    });
    if (!uri) return;

    const exported = exportPostmanEnvironment(env, includeSecrets);
    await fs.writeFile(uri.fsPath, JSON.stringify(exported, null, 2) + '\n', 'utf8');
    void vscode.window.showInformationMessage(`Exported environment "${env.name}".`);
  });

  register('localpost.manageCookies', async () => {
    await deps.panels.openCookieManagerPanel();
  });

  register('localpost.clearHistory', async () => {
    const choice = await vscode.window.showWarningMessage(
      'Clear all local request history?',
      { modal: true },
      'Clear',
    );
    if (choice !== 'Clear') return;
    await deps.getRepository().clearHistory();
  });

  register('localpost.saveHistoryToCollection', async (node?: unknown) => {
    const histNode = node as HistoryTreeNode | undefined;
    if (!histNode || histNode.kind !== 'history') return;
    const repo = deps.getRepository();
    const targets = await repo.listCollectionTargets();

    const picks: Array<{ label: string; collectionId?: string; folderId?: string; createNew?: boolean }> = [
      ...targets.map((t) => ({
        label: t.label,
        collectionId: t.collectionId,
        folderId: t.folderId,
      })),
      { label: '$(add) Create new collection...', createNew: true },
    ];

    const selected = await vscode.window.showQuickPick(picks, {
      placeHolder: 'Save history request to which collection?',
    });
    if (!selected) return;

    let collectionId = selected.collectionId;
    if (selected.createNew) {
      const colName = await vscode.window.showInputBox({
        prompt: 'New collection name',
        placeHolder: 'My API',
      });
      if (!colName?.trim()) return;
      const col = await repo.createCollection(colName.trim());
      collectionId = col.id;
    }
    if (!collectionId) return;

    const reqCopy: ApiRequest = {
      ...structuredClone(histNode.entry.request),
      id: crypto.randomUUID(),
    };
    await repo.saveRequestToCollection(collectionId, reqCopy, selected.folderId);
    void vscode.window.showInformationMessage(`Saved "${reqCopy.name}" to collection.`);
  });

  register('localpost.openStorageFolder', async () => {
    const dir = deps.getRepository().getRootDir();
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(dir));
  });

  register('localpost.refreshAll', () => {
    deps.collectionsTree.refresh();
    deps.environmentsTree.refresh();
    deps.historyTree.refresh();
    void deps.panels.broadcastSyncState();
  });

  register('localpost.editCollectionSettings', async (node?: unknown) => {
    const treeNode = node as CollectionTreeNode | undefined;
    if (treeNode && treeNode.kind === 'collection') {
      await deps.panels.openCollectionSettingsPanel(treeNode.collection.id);
      return;
    }
    if (treeNode && treeNode.kind === 'folder') {
      await deps.panels.openCollectionSettingsPanel(treeNode.collectionId, treeNode.folder.id);
      return;
    }

    const collections = await deps.getRepository().listCollections();
    if (collections.length === 0) {
      void vscode.window.showInformationMessage('Create a collection first to configure settings.');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      collections.map((c) => ({ label: c.name, collectionId: c.id })),
      { placeHolder: 'Select a collection to configure Auth & Variables' },
    );
    if (picked) {
      await deps.panels.openCollectionSettingsPanel(picked.collectionId);
    }
  });

  register('localpost.switchEnvironment', async () => {
    const repo = deps.getRepository();
    const [environments, activeId] = await Promise.all([
      repo.listEnvironments(),
      repo.getActiveEnvironmentId(),
    ]);

    type EnvPick = vscode.QuickPickItem & {
      action: 'none' | 'env' | 'manage';
      envId?: string;
    };

    const picks: EnvPick[] = [
      {
        label: `${activeId === null ? '$(check) ' : ''}No Environment`,
        description: 'Disable active environment variables',
        action: 'none',
      },
      ...environments.map((env) => ({
        label: `${env.id === activeId ? '$(check) ' : ''}${env.name}`,
        description: `${env.variables.filter((v) => v.enabled && v.key).length} vars`,
        action: 'env' as const,
        envId: env.id,
      })),
      { label: '', kind: vscode.QuickPickItemKind.Separator, action: 'manage' },
      {
        label: '$(edit) Manage Environments...',
        description: 'Open LocalPost Environment Editor',
        action: 'manage',
      },
    ];

    const selected = await vscode.window.showQuickPick(picks, {
      placeHolder: 'Switch active LocalPost environment',
    });
    if (!selected) return;

    if (selected.action === 'none') {
      await repo.setActiveEnvironmentId(null);
    } else if (selected.action === 'env' && selected.envId) {
      await repo.setActiveEnvironmentId(selected.envId);
    } else if (selected.action === 'manage') {
      await deps.panels.openEnvironmentPanel(activeId ?? 'globals');
    }
  });

  register('localpost.searchRequests', async () => {
    const repo = deps.getRepository();
    const [collections, history] = await Promise.all([
      repo.listCollections(),
      repo.listHistory(),
    ]);

    type SearchPick = vscode.QuickPickItem & {
      entryKind?: 'collection' | 'history';
      collectionId?: string;
      requestId?: string;
      historyRequest?: ApiRequest;
    };

    const picks: SearchPick[] = [];

    if (collections.length > 0) {
      picks.push({ label: 'Collections', kind: vscode.QuickPickItemKind.Separator });
      const collect = (
        collectionId: string,
        collectionName: string,
        items: CollectionItem[],
        folderPath: string[],
      ): void => {
        for (const item of items) {
          if (item.type === 'folder') {
            collect(collectionId, collectionName, item.items, [...folderPath, item.name]);
          } else {
            const loc =
              folderPath.length > 0
                ? `${collectionName} / ${folderPath.join(' / ')}`
                : collectionName;
            picks.push({
              label: `[${item.request.method}] ${item.request.name}`,
              description: loc,
              detail: item.request.url || '(no URL)',
              entryKind: 'collection',
              collectionId,
              requestId: item.id,
            });
          }
        }
      };

      for (const col of collections) {
        collect(col.id, col.name, col.items, []);
      }
    }

    if (history.length > 0) {
      picks.push({ label: 'Recent History', kind: vscode.QuickPickItemKind.Separator });
      for (const h of history.slice(0, 30)) {
        const status = h.error ? 'ERR' : h.statusCode ? String(h.statusCode) : '—';
        picks.push({
          label: `[${h.method}] ${h.request.name || h.url || '(empty)'}`,
          description: `History · ${status} · ${h.durationMs}ms`,
          detail: h.resolvedUrl || h.url || '(no URL)',
          entryKind: 'history',
          historyRequest: h.request,
        });
      }
    }

    if (picks.length === 0) {
      void vscode.window.showInformationMessage('No saved requests or history entries yet.');
      return;
    }

    const picked = await vscode.window.showQuickPick(picks, {
      placeHolder: 'Search LocalPost requests across collections and history...',
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (!picked) return;

    if (picked.entryKind === 'collection' && picked.collectionId && picked.requestId) {
      const col = await repo.getCollection(picked.collectionId);
      const found = col ? repo.findRequest(col, picked.requestId) : undefined;
      if (col && found) {
        await deps.panels.openRequestPanel(found.request, {
          collectionId: col.id,
          folderId: found.folderId,
          requestItemId: found.item.id,
          collectionName: col.name,
          inheritedAuth: found.inheritedAuth,
        });
      }
    } else if (picked.entryKind === 'history' && picked.historyRequest) {
      const snapshot: ApiRequest = {
        ...structuredClone(picked.historyRequest),
        id: crypto.randomUUID(),
      };
      await deps.panels.openRequestPanel(snapshot);
    }
  });
}
