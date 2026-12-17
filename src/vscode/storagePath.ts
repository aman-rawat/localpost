import * as path from 'path';
import * as vscode from 'vscode';
import { SecretStore } from '../core/storage/localRepository';

export interface LocalPostConfig {
  storageMode: 'workspace' | 'global';
  historyLimit: number;
  enableScripts: boolean;
  scriptTimeoutMs: number;
  defaultTimeoutMs: number;
  maxResponseSizeBytes: number;
}

export function getLocalPostConfig(): LocalPostConfig {
  const cfg = vscode.workspace.getConfiguration('localpost');
  const storageMode = cfg.get<string>('storageMode', 'workspace') === 'global'
    ? 'global'
    : 'workspace';
  const historyLimit = Math.max(10, Math.min(2000, cfg.get<number>('historyLimit', 200)));
  const enableScripts = cfg.get<boolean>('enableScripts', true);
  const scriptTimeoutMs = Math.max(100, Math.min(30000, cfg.get<number>('scriptTimeoutMs', 5000)));
  const defaultTimeoutMs = Math.max(1000, Math.min(300000, cfg.get<number>('defaultTimeoutMs', 30000)));
  const maxResponseSizeMb = Math.max(1, Math.min(200, cfg.get<number>('maxResponseSizeMb', 50)));

  return {
    storageMode,
    historyLimit,
    enableScripts,
    scriptTimeoutMs,
    defaultTimeoutMs,
    maxResponseSizeBytes: maxResponseSizeMb * 1024 * 1024,
  };
}

export function resolveStorageRoot(context: vscode.ExtensionContext): string {
  const config = getLocalPostConfig();
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (config.storageMode === 'workspace' && workspaceFolders && workspaceFolders.length > 0) {
    return path.join(workspaceFolders[0].uri.fsPath, '.localpost');
  }
  return path.join(context.globalStorageUri.fsPath, 'localpost-data');
}

export class VscodeSecretStore implements SecretStore {
  constructor(private readonly storage: vscode.SecretStorage) {}

  async get(key: string): Promise<string | undefined> {
    return this.storage.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    await this.storage.store(key, value);
  }

  async delete(key: string): Promise<void> {
    await this.storage.delete(key);
  }
}
