import * as vscode from 'vscode';
import {
  ApiRequest,
  Collection,
  CollectionItem,
  FolderItem,
  HttpMethod,
} from '../shared/types';
import { LocalRepository } from '../core/storage/localRepository';

export type CollectionTreeNode =
  | {
      kind: 'collection';
      collection: Collection;
    }
  | {
      kind: 'folder';
      collectionId: string;
      folder: FolderItem;
    }
  | {
      kind: 'request';
      collectionId: string;
      folderId?: string;
      request: ApiRequest;
    };

export class CollectionsTreeProvider
  implements vscode.TreeDataProvider<CollectionTreeNode>
{
  private readonly _onDidChangeTreeData =
    new vscode.EventEmitter<CollectionTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private repository: LocalRepository) {}

  setRepository(repo: LocalRepository): void {
    this.repository = repo;
    this.refresh();
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: CollectionTreeNode): vscode.TreeItem {
    if (element.kind === 'collection') {
      const count = countRequests(element.collection.items);
      const item = new vscode.TreeItem(
        element.collection.name,
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.id = `col:${element.collection.id}`;
      item.contextValue = 'collection';
      item.description = `${count} ${count === 1 ? 'req' : 'reqs'}`;
      item.iconPath = new vscode.ThemeIcon('folder-library');
      item.tooltip = element.collection.description || element.collection.name;
      return item;
    }

    if (element.kind === 'folder') {
      const count = countRequests(element.folder.items);
      const item = new vscode.TreeItem(
        element.folder.name,
        vscode.TreeItemCollapsibleState.Collapsed,
      );
      item.id = `folder:${element.collectionId}:${element.folder.id}`;
      item.contextValue = 'folder';
      item.description = `${count}`;
      item.iconPath = new vscode.ThemeIcon('folder');
      return item;
    }

    const item = new vscode.TreeItem(
      element.request.name,
      vscode.TreeItemCollapsibleState.None,
    );
    item.id = `req:${element.collectionId}:${element.request.id}`;
    item.contextValue = 'request';
    item.description = element.request.method;
    item.tooltip = `${element.request.method} ${element.request.url || '(no URL)'}`;
    item.iconPath = methodIcon(element.request.method);
    item.command = {
      command: 'localpost.openRequest',
      title: 'Open Request',
      arguments: [element],
    };
    return item;
  }

  async getChildren(element?: CollectionTreeNode): Promise<CollectionTreeNode[]> {
    if (!element) {
      const collections = await this.repository.listCollections();
      return collections.map((collection) => ({ kind: 'collection', collection }));
    }

    if (element.kind === 'collection') {
      return mapItems(element.collection.id, undefined, element.collection.items);
    }

    if (element.kind === 'folder') {
      return mapItems(element.collectionId, element.folder.id, element.folder.items);
    }

    return [];
  }
}

function mapItems(
  collectionId: string,
  folderId: string | undefined,
  items: CollectionItem[],
): CollectionTreeNode[] {
  return items.map((item) => {
    if (item.type === 'folder') {
      return { kind: 'folder', collectionId, folder: item };
    }
    return {
      kind: 'request',
      collectionId,
      folderId,
      request: item.request,
    };
  });
}

function countRequests(items: CollectionItem[]): number {
  let total = 0;
  for (const item of items) {
    if (item.type === 'request') total++;
    else total += countRequests(item.items);
  }
  return total;
}

function methodIcon(method: HttpMethod): vscode.ThemeIcon {
  switch (method) {
    case 'GET':
      return new vscode.ThemeIcon('symbol-event', new vscode.ThemeColor('charts.green'));
    case 'POST':
      return new vscode.ThemeIcon('symbol-event', new vscode.ThemeColor('charts.yellow'));
    case 'PUT':
      return new vscode.ThemeIcon('symbol-event', new vscode.ThemeColor('charts.blue'));
    case 'PATCH':
      return new vscode.ThemeIcon('symbol-event', new vscode.ThemeColor('charts.purple'));
    case 'DELETE':
      return new vscode.ThemeIcon('symbol-event', new vscode.ThemeColor('charts.red'));
    default:
      return new vscode.ThemeIcon('symbol-event', new vscode.ThemeColor('charts.foreground'));
  }
}
