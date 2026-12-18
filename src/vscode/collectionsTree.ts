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

const COLLECTION_DND_MIME = 'application/vnd.code.tree.localpost.collections';

interface DragPayloadItem {
  collectionId: string;
  itemId: string;
}

export class CollectionsTreeProvider
  implements
    vscode.TreeDataProvider<CollectionTreeNode>,
    vscode.TreeDragAndDropController<CollectionTreeNode>
{
  private readonly _onDidChangeTreeData =
    new vscode.EventEmitter<CollectionTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  readonly dragMimeTypes = [COLLECTION_DND_MIME];
  readonly dropMimeTypes = [COLLECTION_DND_MIME];

  constructor(
    private repository: LocalRepository,
    private readonly onItemsMoved?: () => Promise<void> | void,
  ) {}

  handleDrag(
    source: readonly CollectionTreeNode[],
    dataTransfer: vscode.DataTransfer,
  ): void {
    const payload: DragPayloadItem[] = [];
    for (const node of source) {
      if (node.kind === 'request') {
        payload.push({ collectionId: node.collectionId, itemId: node.request.id });
      } else if (node.kind === 'folder') {
        payload.push({ collectionId: node.collectionId, itemId: node.folder.id });
      }
    }
    if (payload.length > 0) {
      dataTransfer.set(COLLECTION_DND_MIME, new vscode.DataTransferItem(JSON.stringify(payload)));
    }
  }

  async handleDrop(
    target: CollectionTreeNode | undefined,
    dataTransfer: vscode.DataTransfer,
  ): Promise<void> {
    if (!target) return;
    const rawItem = dataTransfer.get(COLLECTION_DND_MIME);
    if (!rawItem) return;

    let items: DragPayloadItem[] = [];
    try {
      const parsed = JSON.parse(await rawItem.asString()) as unknown;
      if (Array.isArray(parsed)) {
        items = parsed.filter(
          (x): x is DragPayloadItem =>
            Boolean(x && typeof x === 'object' && typeof (x as DragPayloadItem).collectionId === 'string' && typeof (x as DragPayloadItem).itemId === 'string'),
        );
      }
    } catch {
      return;
    }

    let anyMoved = false;
    for (const dragged of items) {
      let dest:
        | { collectionId: string; targetFolderId?: string; beforeItemId?: string }
        | undefined;

      if (target.kind === 'collection') {
        dest = { collectionId: target.collection.id };
      } else if (target.kind === 'folder') {
        dest = { collectionId: target.collectionId, targetFolderId: target.folder.id };
      } else if (target.kind === 'request') {
        dest = {
          collectionId: target.collectionId,
          targetFolderId: target.folderId,
          beforeItemId: target.request.id,
        };
      }

      if (!dest) continue;
      const moved = await this.repository.moveCollectionItem(dragged, dest);
      if (moved) anyMoved = true;
    }

    if (anyMoved && this.onItemsMoved) {
      await this.onItemsMoved();
    }
  }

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
