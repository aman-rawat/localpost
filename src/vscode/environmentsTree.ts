import * as vscode from 'vscode';
import { Environment } from '../shared/types';
import { LocalRepository } from '../core/storage/localRepository';

export type EnvironmentTreeNode =
  | { kind: 'globals'; count: number }
  | { kind: 'environment'; environment: Environment; active: boolean };

export class EnvironmentsTreeProvider
  implements vscode.TreeDataProvider<EnvironmentTreeNode>
{
  private readonly _onDidChangeTreeData =
    new vscode.EventEmitter<EnvironmentTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private repository: LocalRepository) {}

  setRepository(repo: LocalRepository): void {
    this.repository = repo;
    this.refresh();
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: EnvironmentTreeNode): vscode.TreeItem {
    if (element.kind === 'globals') {
      const item = new vscode.TreeItem('Globals', vscode.TreeItemCollapsibleState.None);
      item.id = 'env:globals';
      item.contextValue = 'globals';
      item.description = `${element.count} vars`;
      item.iconPath = new vscode.ThemeIcon('globe');
      item.command = {
        command: 'localpost.editEnvironment',
        title: 'Edit Globals',
        arguments: [element],
      };
      return item;
    }

    const enabledCount = element.environment.variables.filter((v) => v.enabled && v.key).length;
    const item = new vscode.TreeItem(
      element.environment.name,
      vscode.TreeItemCollapsibleState.None,
    );
    item.id = `env:${element.environment.id}`;
    item.contextValue = element.active ? 'activeEnvironment' : 'environment';
    item.description = element.active
      ? `Active · ${enabledCount} vars`
      : `${enabledCount} vars`;
    item.iconPath = element.active
      ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('charts.green'))
      : new vscode.ThemeIcon('symbol-variable');
    item.command = {
      command: 'localpost.editEnvironment',
      title: 'Edit Environment',
      arguments: [element],
    };
    return item;
  }

  async getChildren(element?: EnvironmentTreeNode): Promise<EnvironmentTreeNode[]> {
    if (element) return [];

    const [globals, environments, activeId] = await Promise.all([
      this.repository.getGlobals(),
      this.repository.listEnvironments(),
      this.repository.getActiveEnvironmentId(),
    ]);

    const nodes: EnvironmentTreeNode[] = [
      {
        kind: 'globals',
        count: globals.filter((g) => g.enabled && g.key).length,
      },
      ...environments.map((environment) => ({
        kind: 'environment' as const,
        environment,
        active: environment.id === activeId,
      })),
    ];

    return nodes;
  }
}
