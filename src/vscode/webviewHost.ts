import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  ApiRequest,
  AuthConfig,
  DEFAULT_UI_PREFERENCES,
  HostToWebviewMessage,
  RequestPanelContext,
  UiPreferences,
  VariableItem,
  WebviewMode,
  WebviewToHostMessage,
} from '../shared/types';
import { LocalRepository } from '../core/storage/localRepository';
import { executeRequestPipeline } from '../core/runner/requestPipeline';
import { HttpClientError } from '../core/http/httpClient';
import { parseCurlCommand } from '../core/importExport/curlParser';
import { generateCodeSnippet } from '../core/importExport/codeGenerator';
import { collectRequestsForRun, runCollection } from '../core/runner/collectionRunner';
import { getLocalPostConfig } from './storagePath';

export interface UiPreferencesStore {
  get(): UiPreferences;
  update(patch: Partial<UiPreferences>): Promise<UiPreferences>;
}

class MemoryUiPreferencesStore implements UiPreferencesStore {
  private prefs: UiPreferences = { ...DEFAULT_UI_PREFERENCES };

  get(): UiPreferences {
    return { ...this.prefs };
  }

  async update(patch: Partial<UiPreferences>): Promise<UiPreferences> {
    this.prefs = { ...this.prefs, ...patch };
    return this.get();
  }
}

interface OpenRequestPanel {
  key: string;
  panel: vscode.WebviewPanel;
  request: ApiRequest;
  context: RequestPanelContext;
  isDirty: boolean;
  abortController?: AbortController;
}

interface OpenCollectionSettingsPanel {
  key: string;
  panel: vscode.WebviewPanel;
  collectionId: string;
  folderId?: string;
}

export class WebviewPanelManager implements vscode.Disposable {
  private readonly requestPanels = new Map<string, OpenRequestPanel>();
  private environmentPanel?: vscode.WebviewPanel;
  private environmentSelectedId: string | 'globals' = 'globals';
  private cookiesPanel?: vscode.WebviewPanel;
  private runnerPanels = new Map<string, { panel: vscode.WebviewPanel; abortController?: AbortController }>();
  private readonly collectionSettingsPanels = new Map<string, OpenCollectionSettingsPanel>();
  private readonly approvedFilePaths = new Set<string>();
  private readonly uiPrefsStore: UiPreferencesStore;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private repository: LocalRepository,
    uiPrefsStore?: UiPreferencesStore,
  ) {
    this.uiPrefsStore = uiPrefsStore ?? new MemoryUiPreferencesStore();
  }

  setRepository(repo: LocalRepository): void {
    this.repository = repo;
    void this.broadcastSyncState();
  }

  getOpenPanelCount(): number {
    return (
      this.requestPanels.size +
      (this.environmentPanel ? 1 : 0) +
      (this.cookiesPanel ? 1 : 0) +
      this.runnerPanels.size +
      this.collectionSettingsPanels.size
    );
  }

  async openRequestPanel(
    request: ApiRequest,
    panelContext: RequestPanelContext = {},
  ): Promise<vscode.WebviewPanel> {
    const key =
      panelContext.collectionId && panelContext.requestItemId
        ? `${panelContext.collectionId}:${panelContext.requestItemId}`
        : `scratch:${request.id}`;

    const existing = this.requestPanels.get(key);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Active);
      return existing.panel;
    }

    const panel = vscode.window.createWebviewPanel(
      'localpost.request',
      formatRequestTabTitle(request, false),
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
          vscode.Uri.joinPath(this.extensionUri, 'media'),
        ],
      },
    );

    panel.webview.html = this.buildWebviewHtml(panel.webview, 'request');

    const entry: OpenRequestPanel = {
      key,
      panel,
      request: structuredClone(request),
      context: { ...panelContext },
      isDirty: false,
    };
    this.requestPanels.set(key, entry);

    panel.onDidDispose(() => {
      entry.abortController?.abort();
      this.requestPanels.delete(entry.key);
    });

    panel.webview.onDidReceiveMessage(async (msg: WebviewToHostMessage) => {
      await this.handleRequestMessage(entry, msg);
    });

    return panel;
  }

  async openEnvironmentPanel(
    selectedId: string | 'globals' = 'globals',
  ): Promise<vscode.WebviewPanel> {
    this.environmentSelectedId = selectedId;

    if (this.environmentPanel) {
      this.environmentPanel.reveal(vscode.ViewColumn.Active);
      await this.pushEnvironmentsState(this.environmentPanel, selectedId, true);
      return this.environmentPanel;
    }

    const panel = vscode.window.createWebviewPanel(
      'localpost.environments',
      'LocalPost Environments',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      },
    );
    panel.webview.html = this.buildWebviewHtml(panel.webview, 'environment');
    this.environmentPanel = panel;

    panel.onDidDispose(() => {
      this.environmentPanel = undefined;
    });

    panel.webview.onDidReceiveMessage(async (msg: WebviewToHostMessage) => {
      if (msg.type === 'ready') {
        await this.pushEnvironmentsState(panel, this.environmentSelectedId, true);
      } else if (msg.type === 'saveEnvironment') {
        await this.repository.saveEnvironment(msg.environment);
        this.environmentSelectedId = msg.environment.id;
        await this.pushEnvironmentsState(panel, msg.environment.id, false);
        this.post(panel, { type: 'toast', level: 'info', message: `Saved environment "${msg.environment.name}"` });
      } else if (msg.type === 'createEnvironment') {
        const created = await this.repository.createEnvironment(msg.name);
        this.environmentSelectedId = created.id;
        await this.pushEnvironmentsState(panel, created.id, true);
      } else if (msg.type === 'deleteEnvironment') {
        await this.repository.deleteEnvironment(msg.environmentId);
        this.environmentSelectedId = 'globals';
        await this.pushEnvironmentsState(panel, 'globals', true);
      } else if (msg.type === 'saveGlobals') {
        await this.repository.saveGlobals(msg.variables);
        this.environmentSelectedId = 'globals';
        await this.pushEnvironmentsState(panel, 'globals', false);
        this.post(panel, { type: 'toast', level: 'info', message: 'Saved global variables' });
      } else if (msg.type === 'setActiveEnvironment') {
        await this.repository.setActiveEnvironmentId(msg.environmentId);
        await this.pushEnvironmentsState(panel, this.environmentSelectedId, false);
      }
    });

    return panel;
  }

  async openCookieManagerPanel(): Promise<vscode.WebviewPanel> {
    if (this.cookiesPanel) {
      this.cookiesPanel.reveal(vscode.ViewColumn.Active);
      const cookies = await this.repository.listCookies();
      this.post(this.cookiesPanel, { type: 'initCookies', cookies });
      return this.cookiesPanel;
    }

    const panel = vscode.window.createWebviewPanel(
      'localpost.cookies',
      'LocalPost Cookies',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      },
    );
    panel.webview.html = this.buildWebviewHtml(panel.webview, 'cookies');
    this.cookiesPanel = panel;

    panel.onDidDispose(() => {
      this.cookiesPanel = undefined;
    });

    panel.webview.onDidReceiveMessage(async (msg: WebviewToHostMessage) => {
      if (msg.type === 'ready') {
        const cookies = await this.repository.listCookies();
        this.post(panel, { type: 'initCookies', cookies });
      } else if (msg.type === 'saveCookies') {
        await this.repository.saveCookies(msg.cookies);
        this.post(panel, { type: 'toast', level: 'info', message: 'Saved local cookies' });
      } else if (msg.type === 'clearCookies') {
        await this.repository.clearCookies();
        this.post(panel, { type: 'initCookies', cookies: [] });
        this.post(panel, { type: 'toast', level: 'info', message: 'Cleared all local cookies' });
      }
    });

    return panel;
  }

  async openRunnerPanel(
    collectionId: string,
    folderId?: string,
  ): Promise<vscode.WebviewPanel> {
    const col = await this.repository.getCollection(collectionId);
    if (!col) {
      throw new Error('Collection not found');
    }

    const { items, folderName } = collectRequestsForRun(col, folderId);
    const runnerKey = `${collectionId}:${folderId ?? 'root'}`;
    const existing = this.runnerPanels.get(runnerKey);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Active);
      return existing.panel;
    }

    const title = folderName ? `Run: ${col.name} / ${folderName}` : `Run: ${col.name}`;
    const panel = vscode.window.createWebviewPanel(
      'localpost.runner',
      title,
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      },
    );
    panel.webview.html = this.buildWebviewHtml(panel.webview, 'runner');

    const state: { panel: vscode.WebviewPanel; abortController?: AbortController } = { panel };
    this.runnerPanels.set(runnerKey, state);

    panel.onDidDispose(() => {
      state.abortController?.abort();
      this.runnerPanels.delete(runnerKey);
    });

    panel.webview.onDidReceiveMessage(async (msg: WebviewToHostMessage) => {
      if (msg.type === 'ready') {
        const [environments, activeEnvironmentId] = await Promise.all([
          this.repository.listEnvironments(),
          this.repository.getActiveEnvironmentId(),
        ]);
        this.post(panel, {
          type: 'initRunner',
          collectionId,
          collectionName: col.name,
          folderId,
          folderName,
          requestCount: items.length,
          environments,
          activeEnvironmentId,
        });
      } else if (msg.type === 'setActiveEnvironment') {
        await this.repository.setActiveEnvironmentId(msg.environmentId);
      } else if (msg.type === 'stopRunner') {
        state.abortController?.abort();
      } else if (msg.type === 'startRunner') {
        state.abortController?.abort();
        const ac = new AbortController();
        state.abortController = ac;
        const cfg = getLocalPostConfig();
        try {
          const summary = await runCollection({
            repository: this.repository,
            collectionId,
            folderId,
            delayMs: msg.delayMs,
            enableScripts: cfg.enableScripts,
            scriptTimeoutMs: cfg.scriptTimeoutMs,
            maxResponseSizeBytes: cfg.maxResponseSizeBytes,
            filterRequestIds: msg.filterRequestIds,
            signal: ac.signal,
            onProgress: (partial) => {
              this.post(panel, { type: 'runnerProgress', summary: partial });
            },
          });
          this.post(panel, { type: 'runnerComplete', summary });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          this.post(panel, { type: 'runnerError', error: message });
          this.post(panel, {
            type: 'toast',
            level: 'error',
            message,
          });
        } finally {
          if (state.abortController === ac) {
            state.abortController = undefined;
          }
        }
      } else if (msg.type === 'openCollectionRequest') {
        const targetCol = await this.repository.getCollection(msg.collectionId);
        const found = targetCol
          ? this.repository.findRequest(targetCol, msg.requestId)
          : undefined;
        if (targetCol && found) {
          await this.openRequestPanel(found.request, {
            collectionId: targetCol.id,
            folderId: found.folderId,
            requestItemId: found.item.id,
            collectionName: targetCol.name,
            inheritedAuth: found.inheritedAuth,
          });
        } else {
          this.post(panel, {
            type: 'toast',
            level: 'error',
            message: 'Request no longer exists in this collection.',
          });
        }
      }
    });

    return panel;
  }

  async openCollectionSettingsPanel(
    collectionId: string,
    folderId?: string,
  ): Promise<vscode.WebviewPanel> {
    const col = await this.repository.getCollection(collectionId);
    if (!col) {
      throw new Error('Collection not found');
    }

    let title = `Settings: ${col.name}`;
    if (folderId) {
      const foundFolder = this.repository.getFolderWithParentAuth(col, folderId);
      if (!foundFolder) {
        throw new Error('Folder not found');
      }
      title = `Settings: ${col.name} / ${foundFolder.folder.name}`;
    }

    const key = `colSettings:${collectionId}:${folderId ?? 'root'}`;
    const existing = this.collectionSettingsPanels.get(key);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Active);
      await this.pushCollectionSettingsState(existing);
      return existing.panel;
    }

    const panel = vscode.window.createWebviewPanel(
      'localpost.collectionSettings',
      title,
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      },
    );
    panel.webview.html = this.buildWebviewHtml(panel.webview, 'collectionSettings');

    const entry: OpenCollectionSettingsPanel = { key, panel, collectionId, folderId };
    this.collectionSettingsPanels.set(key, entry);

    panel.onDidDispose(() => {
      this.collectionSettingsPanels.delete(key);
    });

    panel.webview.onDidReceiveMessage(async (msg: WebviewToHostMessage) => {
      if (msg.type === 'ready') {
        await this.pushCollectionSettingsState(entry);
      } else if (msg.type === 'saveCollectionSettings') {
        const updated = await this.repository.updateCollectionSettings(msg.collectionId, {
          name: msg.name,
          description: msg.description,
          auth: msg.auth,
          variables: msg.variables,
        });
        if (updated) {
          panel.title = `Settings: ${updated.name}`;
          await this.pushCollectionSettingsState(entry);
          this.post(panel, {
            type: 'toast',
            level: 'info',
            message: `Saved settings for "${updated.name}"`,
          });
        }
      } else if (msg.type === 'saveFolderAuth') {
        const ok = await this.repository.updateFolderAuth(
          msg.collectionId,
          msg.folderId,
          msg.auth,
        );
        if (ok) {
          await this.pushCollectionSettingsState(entry);
          this.post(panel, {
            type: 'toast',
            level: 'info',
            message: 'Saved folder auth settings',
          });
        }
      }
    });

    return panel;
  }

  async reconcileMovedRequests(): Promise<void> {
    const collections = await this.repository.listCollections();
    const updates: Array<{ oldKey: string; newKey: string; entry: OpenRequestPanel }> = [];

    for (const [oldKey, entry] of this.requestPanels.entries()) {
      const reqId = entry.context.requestItemId;
      if (!reqId) continue;

      for (const col of collections) {
        const found = this.repository.findRequest(col, reqId);
        if (found) {
          const newKey = `${col.id}:${found.item.id}`;
          entry.context = {
            collectionId: col.id,
            folderId: found.folderId,
            requestItemId: found.item.id,
            collectionName: col.name,
            inheritedAuth: found.inheritedAuth,
          };
          if (newKey !== oldKey) {
            updates.push({ oldKey, newKey, entry });
          }
          break;
        }
      }
    }

    for (const u of updates) {
      this.requestPanels.delete(u.oldKey);
      u.entry.key = u.newKey;
      this.requestPanels.set(u.newKey, u.entry);
    }

    await this.broadcastSyncState();
  }

  async broadcastSyncState(): Promise<void> {
    const [environments, activeEnvironmentId, globals, collectionTargets, cookies] =
      await Promise.all([
        this.repository.listEnvironments(),
        this.repository.getActiveEnvironmentId(),
        this.repository.getGlobals(),
        this.repository.listCollectionTargets(),
        this.repository.listCookies(),
      ]);

    for (const entry of this.requestPanels.values()) {
      let colVars: VariableItem[] = [];
      let inheritedAuth: AuthConfig | undefined = entry.context.inheritedAuth;

      if (entry.context.collectionId) {
        const col = await this.repository.getCollection(entry.context.collectionId);
        if (col) {
          colVars = col.variables ?? [];
          entry.context.collectionName = col.name;
          if (entry.context.requestItemId) {
            const found = this.repository.findRequest(col, entry.context.requestItemId);
            if (found) {
              inheritedAuth = found.inheritedAuth;
              entry.context.folderId = found.folderId;
              entry.context.inheritedAuth = found.inheritedAuth;
            }
          }
        }
      }

      this.post(entry.panel, {
        type: 'syncState',
        environments,
        activeEnvironmentId,
        globals,
        collectionVariables: colVars,
        collectionTargets,
        inheritedAuth,
        context: entry.context,
      });
    }

    if (this.environmentPanel) {
      this.post(this.environmentPanel, {
        type: 'initEnvironments',
        environments,
        globals,
        activeEnvironmentId,
        selectedId: this.environmentSelectedId,
      });
    }

    if (this.cookiesPanel) {
      this.post(this.cookiesPanel, {
        type: 'initCookies',
        cookies,
      });
    }

    for (const settingsEntry of this.collectionSettingsPanels.values()) {
      await this.pushCollectionSettingsState(settingsEntry);
    }
  }

  dispose(): void {
    for (const entry of this.requestPanels.values()) {
      entry.abortController?.abort();
      entry.panel.dispose();
    }
    this.requestPanels.clear();
    this.environmentPanel?.dispose();
    this.cookiesPanel?.dispose();
    for (const r of this.runnerPanels.values()) {
      r.abortController?.abort();
      r.panel.dispose();
    }
    this.runnerPanels.clear();
    for (const s of this.collectionSettingsPanels.values()) {
      s.panel.dispose();
    }
    this.collectionSettingsPanels.clear();
  }

  private async handleRequestMessage(
    entry: OpenRequestPanel,
    msg: WebviewToHostMessage,
  ): Promise<void> {
    if (msg.type === 'ready') {
      const [environments, activeEnvironmentId, globals, collectionTargets, colVars] =
        await Promise.all([
          this.repository.listEnvironments(),
          this.repository.getActiveEnvironmentId(),
          this.repository.getGlobals(),
          this.repository.listCollectionTargets(),
          this.getCollectionVariables(entry.context.collectionId),
        ]);
      this.post(entry.panel, {
        type: 'initRequest',
        request: entry.request,
        context: entry.context,
        environments,
        activeEnvironmentId,
        globals,
        collectionVariables: colVars,
        collectionTargets,
        isDirty: entry.isDirty,
        uiPreferences: this.uiPrefsStore.get(),
      });
      return;
    }

    if (msg.type === 'requestChanged') {
      entry.request = msg.request;
      entry.isDirty = msg.isDirty;
      entry.panel.title = formatRequestTabTitle(msg.request, msg.isDirty);
      return;
    }

    if (msg.type === 'cancelRequest') {
      entry.abortController?.abort();
      return;
    }

    if (msg.type === 'sendRequest') {
      entry.request = msg.request;
      entry.abortController?.abort();
      const ac = new AbortController();
      entry.abortController = ac;
      this.post(entry.panel, { type: 'requestSending' });

      const cfg = getLocalPostConfig();
      const colVars = await this.getCollectionVariables(entry.context.collectionId);

      try {
        this.assertApprovedLocalFiles(msg.request);
        const response = await executeRequestPipeline({
          repository: this.repository,
          request: msg.request,
          collectionId: entry.context.collectionId,
          inheritedAuth: entry.context.inheritedAuth,
          collectionVariables: colVars,
          signal: ac.signal,
          enableScripts: cfg.enableScripts,
          scriptTimeoutMs: cfg.scriptTimeoutMs,
          maxResponseSizeBytes: cfg.maxResponseSizeBytes,
          recordHistory: true,
        });
        if (entry.abortController !== ac) return;
        this.post(entry.panel, { type: 'requestResponse', response });
      } catch (err: unknown) {
        if (entry.abortController !== ac) return;
        if (ac.signal.aborted || (err instanceof HttpClientError && err.code === 'ABORTED')) {
          this.post(entry.panel, { type: 'requestCancelled' });
        } else if (err instanceof HttpClientError) {
          this.post(entry.panel, {
            type: 'requestError',
            error: err.message,
            code: err.code,
            canDisableSslVerify: err.canDisableSslVerify,
          });
        } else {
          this.post(entry.panel, {
            type: 'requestError',
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        if (entry.abortController === ac) {
          entry.abortController = undefined;
        }
      }
      return;
    }

    if (msg.type === 'saveRequest') {
      try {
        let collectionId = msg.target?.collectionId ?? entry.context.collectionId;
        let folderId = msg.target ? msg.target.folderId : entry.context.folderId;

        if (msg.target?.newCollectionName?.trim()) {
          const createdCol = await this.repository.createCollection(
            msg.target.newCollectionName.trim(),
          );
          collectionId = createdCol.id;
          folderId = undefined;
        }

        if (!collectionId) {
          this.post(entry.panel, {
            type: 'toast',
            level: 'error',
            message: 'Select a collection to save this request.',
          });
          return;
        }

        const saved = await this.repository.saveRequestToCollection(
          collectionId,
          msg.request,
          folderId,
        );
        const col = await this.repository.getCollection(collectionId);
        const found = col ? this.repository.findRequest(col, saved.id) : undefined;

        // Re-key panel map if it transitioned from scratch -> saved
        const newKey = `${collectionId}:${saved.id}`;
        if (entry.key !== newKey) {
          this.requestPanels.delete(entry.key);
          entry.key = newKey;
          this.requestPanels.set(newKey, entry);
        }

        entry.request = structuredClone(saved.request);
        entry.isDirty = false;
        entry.context = {
          collectionId,
          folderId: found?.folderId,
          requestItemId: saved.id,
          collectionName: col?.name,
          inheritedAuth: found?.inheritedAuth,
        };
        entry.panel.title = formatRequestTabTitle(entry.request, false);
        this.post(entry.panel, {
          type: 'requestSaved',
          request: entry.request,
          context: entry.context,
        });
        this.post(entry.panel, {
          type: 'toast',
          level: 'info',
          message: `Saved "${entry.request.name}" to ${col?.name ?? 'collection'}`,
        });
      } catch (err: unknown) {
        this.post(entry.panel, {
          type: 'toast',
          level: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (msg.type === 'parseCurl') {
      try {
        const keepName = entry.context.collectionId
          ? msg.currentRequest.name
          : undefined;
        const parsed = parseCurlCommand(msg.curlText, {
          id: msg.currentRequest.id,
          name: keepName,
        });
        // Preserve scripts from current request so pasting a refreshed cURL doesn't wipe tests
        parsed.preRequestScript = msg.currentRequest.preRequestScript;
        parsed.testScript = msg.currentRequest.testScript;

        entry.request = parsed;
        entry.isDirty = true;
        entry.panel.title = formatRequestTabTitle(parsed, true);

        const parts: string[] = [parsed.method];
        if (parsed.headers.length > 0) parts.push(`${parsed.headers.length} header(s)`);
        if (parsed.params.length > 0) parts.push(`${parsed.params.length} param(s)`);
        if (parsed.auth.type !== 'none') parts.push(`${parsed.auth.type} auth`);
        if (parsed.body.mode !== 'none') parts.push(`${parsed.body.mode} body`);

        this.post(entry.panel, {
          type: 'curlParsed',
          request: parsed,
          notice: `Auto-populated from cURL (${parts.join(', ')})`,
        });
      } catch (err: unknown) {
        this.post(entry.panel, {
          type: 'curlParseError',
          error: err instanceof Error ? err.message : 'Failed to parse cURL command',
        });
      }
      return;
    }

    if (msg.type === 'copyCurl') {
      const [activeEnv, globals, colVars] = await Promise.all([
        this.repository.getActiveEnvironment(),
        this.repository.getGlobals(),
        this.getCollectionVariables(entry.context.collectionId),
      ]);
      const curl = generateCodeSnippet(msg.request, 'curl', {
        resolveVariables: msg.resolveVariables,
        scopes: {
          globals,
          collection: colVars,
          environment: activeEnv?.variables ?? [],
        },
        inheritedAuth: entry.context.inheritedAuth,
      });
      await vscode.env.clipboard.writeText(curl);
      this.post(entry.panel, {
        type: 'toast',
        level: 'info',
        message: 'Copied cURL command to clipboard',
      });
      return;
    }

    if (msg.type === 'generateCode') {
      const [activeEnv, globals, colVars] = await Promise.all([
        this.repository.getActiveEnvironment(),
        this.repository.getGlobals(),
        this.getCollectionVariables(entry.context.collectionId),
      ]);
      const code = generateCodeSnippet(msg.request, msg.language, {
        resolveVariables: msg.resolveVariables,
        scopes: {
          globals,
          collection: colVars,
          environment: activeEnv?.variables ?? [],
        },
        inheritedAuth: entry.context.inheritedAuth,
      });
      this.post(entry.panel, {
        type: 'codeSnippetGenerated',
        language: msg.language,
        code,
      });
      return;
    }

    if (msg.type === 'setActiveEnvironment') {
      await this.repository.setActiveEnvironmentId(msg.environmentId);
      return;
    }

    if (msg.type === 'openEnvironmentEditor') {
      await this.openEnvironmentPanel(msg.environmentId ?? 'globals');
      return;
    }

    if (msg.type === 'pickFile') {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        openLabel: 'Select File',
      });
      if (picked && picked[0]) {
        const resolvedPath = path.resolve(picked[0].fsPath);
        this.approvedFilePaths.add(resolvedPath);
        this.post(entry.panel, {
          type: 'filePicked',
          target: msg.target,
          rowId: msg.rowId,
          filePath: resolvedPath,
        });
      }
      return;
    }

    if (msg.type === 'saveResponseToFile') {
      const ext = msg.suggestedExt.replace(/[^a-zA-Z0-9]/g, '') || 'txt';
      const uri = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(`response.${ext}`),
        saveLabel: 'Save Response',
      });
      if (uri) {
        const data = msg.isBase64
          ? Buffer.from(msg.content, 'base64')
          : Buffer.from(msg.content, 'utf8');
        await fs.writeFile(uri.fsPath, data);
        this.post(entry.panel, {
          type: 'toast',
          level: 'info',
          message: `Saved response to ${path.basename(uri.fsPath)}`,
        });
      }
      return;
    }

    if (msg.type === 'copyText') {
      await vscode.env.clipboard.writeText(msg.text);
      this.post(entry.panel, {
        type: 'toast',
        level: 'info',
        message: msg.label ? `Copied ${msg.label} to clipboard` : 'Copied to clipboard',
      });
      return;
    }

    if (msg.type === 'saveUiPreferences') {
      await this.uiPrefsStore.update(msg.preferences);
      return;
    }

    if (msg.type === 'upsertVariable') {
      const ok = await this.repository.upsertVariable({
        scope: msg.scope,
        collectionId: msg.collectionId ?? entry.context.collectionId,
        key: msg.key,
        value: msg.value,
        secret: msg.secret,
      });
      if (ok) {
        this.post(entry.panel, {
          type: 'toast',
          level: 'info',
          message: `Saved "{{${msg.key}}}" to ${msg.scope}`,
        });
      } else {
        this.post(entry.panel, {
          type: 'toast',
          level: 'error',
          message:
            msg.scope === 'environment'
              ? 'No active environment selected. Select an environment or save to Globals.'
              : `Could not save variable "${msg.key}".`,
        });
      }
      return;
    }

    if (msg.type === 'openCollectionSettings') {
      await this.openCollectionSettingsPanel(msg.collectionId, msg.folderId);
      return;
    }

    if (msg.type === 'openResponseInEditor') {
      const doc = await vscode.workspace.openTextDocument({
        content: msg.content,
        language: msg.language || 'plaintext',
      });
      await vscode.window.showTextDocument(doc, {
        preview: false,
        viewColumn: vscode.ViewColumn.Beside,
      });
    }
  }

  private async pushCollectionSettingsState(
    entry: OpenCollectionSettingsPanel,
  ): Promise<void> {
    const col = await this.repository.getCollection(entry.collectionId);
    if (!col) return;

    if (entry.folderId) {
      const found = this.repository.getFolderWithParentAuth(col, entry.folderId);
      if (!found) return;
      this.post(entry.panel, {
        type: 'initCollectionSettings',
        target: 'folder',
        collectionId: col.id,
        collectionName: col.name,
        folderId: found.folder.id,
        folderName: found.folder.name,
        auth: found.folder.auth ?? { type: 'inherit' },
        parentAuth: found.parentAuth,
      });
    } else {
      this.post(entry.panel, {
        type: 'initCollectionSettings',
        target: 'collection',
        collection: col,
      });
    }
  }

  private async pushEnvironmentsState(
    panel: vscode.WebviewPanel,
    selectedId: string | 'globals',
    forceSelect = false,
  ): Promise<void> {
    const [environments, globals, activeEnvironmentId] = await Promise.all([
      this.repository.listEnvironments(),
      this.repository.getGlobals(),
      this.repository.getActiveEnvironmentId(),
    ]);
    this.post(panel, {
      type: 'initEnvironments',
      environments,
      globals,
      activeEnvironmentId,
      selectedId,
      forceSelect,
    });
  }

  private assertApprovedLocalFiles(request: ApiRequest): void {
    const checkPath = (filePath: string, unverified?: boolean): void => {
      if (unverified) {
        throw new HttpClientError(
          `File "${filePath}" was imported and must be re-selected using the file picker before sending.`,
          'UNVERIFIED_FILE',
        );
      }
      const resolved = path.resolve(filePath);
      if (this.approvedFilePaths.has(resolved)) return;

      const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
      const inWorkspace = workspaceFolders.some((folder) => {
        const root = path.resolve(folder.uri.fsPath);
        const rel = path.relative(root, resolved);
        return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
      });
      if (!inWorkspace) {
        throw new HttpClientError(
          `File "${filePath}" is outside the open workspace. Please select it with the file picker before sending.`,
          'UNAPPROVED_FILE',
        );
      }
    };

    if (request.body.mode === 'binary' && request.body.binaryFilePath) {
      checkPath(request.body.binaryFilePath, request.body.binaryUnverifiedFile);
    } else if (request.body.mode === 'formdata') {
      for (const item of request.body.formdata) {
        if (item.enabled && item.fieldType === 'file' && item.filePath) {
          checkPath(item.filePath, item.unverifiedFile);
        }
      }
    }
  }

  private async getCollectionVariables(collectionId?: string): Promise<VariableItem[]> {
    if (!collectionId) return [];
    const col = await this.repository.getCollection(collectionId);
    return col?.variables ?? [];
  }

  private post(panel: vscode.WebviewPanel, message: HostToWebviewMessage): void {
    void panel.webview.postMessage(message);
  }

  private buildWebviewHtml(webview: vscode.Webview, mode: WebviewMode): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'index.js'),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'index.css'),
    );

    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data: blob:`,
      `font-src ${webview.cspSource}`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="${styleUri}" />
    <title>LocalPost</title>
  </head>
  <body>
    <div id="root" data-mode="${mode}"></div>
    <script nonce="${nonce}" type="module" src="${scriptUri}"></script>
  </body>
</html>`;
  }
}

function formatRequestTabTitle(request: ApiRequest, isDirty: boolean): string {
  const base = request.name?.trim() || `${request.method} ${request.url || 'New Request'}`;
  const trimmed = base.length > 36 ? `${base.slice(0, 35)}…` : base;
  return isDirty ? `• ${trimmed}` : trimmed;
}
