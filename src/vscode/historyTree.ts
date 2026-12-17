import * as vscode from 'vscode';
import { HistoryEntry } from '../shared/types';
import { LocalRepository } from '../core/storage/localRepository';

export interface HistoryTreeNode {
  kind: 'history';
  entry: HistoryEntry;
}

export class HistoryTreeProvider implements vscode.TreeDataProvider<HistoryTreeNode> {
  private readonly _onDidChangeTreeData =
    new vscode.EventEmitter<HistoryTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private repository: LocalRepository) {}

  setRepository(repo: LocalRepository): void {
    this.repository = repo;
    this.refresh();
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: HistoryTreeNode): vscode.TreeItem {
    const e = element.entry;
    const labelUrl = shortenUrl(e.url || e.resolvedUrl);
    const item = new vscode.TreeItem(
      `${e.method} ${labelUrl}`,
      vscode.TreeItemCollapsibleState.None,
    );
    item.id = `hist:${e.id}`;
    item.contextValue = 'historyItem';
    const statusPart = e.error
      ? 'ERR'
      : e.statusCode
        ? `${e.statusCode}`
        : '—';
    item.description = `${statusPart} · ${e.durationMs}ms · ${formatRelative(e.timestamp)}`;
    item.tooltip = `${e.method} ${e.resolvedUrl || e.url}\n${e.error ? `Error: ${e.error}` : `Status: ${e.statusCode ?? ''} ${e.statusText ?? ''}`}\nTime: ${new Date(e.timestamp).toLocaleString()}`;
    item.iconPath = e.error || (e.statusCode && e.statusCode >= 400)
      ? new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red'))
      : new vscode.ThemeIcon('history', new vscode.ThemeColor('charts.green'));
    item.command = {
      command: 'localpost.openRequest',
      title: 'Open History Request',
      arguments: [element],
    };
    return item;
  }

  async getChildren(element?: HistoryTreeNode): Promise<HistoryTreeNode[]> {
    if (element) return [];
    const entries = await this.repository.listHistory();
    return entries.map((entry) => ({ kind: 'history', entry }));
  }
}

function shortenUrl(raw: string): string {
  if (!raw) return '(empty)';
  return raw.replace(/^https?:\/\//i, '').slice(0, 48);
}

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
