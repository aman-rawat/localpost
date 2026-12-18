import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  ApiRequest,
  AuthConfig,
  Collection,
  CollectionItem,
  CollectionTargetOption,
  CookieRecord,
  Environment,
  FolderItem,
  HistoryEntry,
  RequestItem,
  StorageMeta,
  VariableItem,
} from '../../shared/types';
import { readJsonSafe, writeJsonAtomic, WriteQueue } from './jsonStore';

export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class MemorySecretStore implements SecretStore {
  private readonly store = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.store.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  size(): number {
    return this.store.size;
  }
}

export type RepositoryChangeKind =
  | 'collections'
  | 'environments'
  | 'history'
  | 'cookies'
  | 'all';

export interface RepositoryOptions {
  historyLimit?: number;
  onCorruptFile?: (backupPath: string) => void;
}

export interface FoundRequestResult {
  collection: Collection;
  item: RequestItem;
  request: ApiRequest;
  folderId?: string;
  folderPath: string[];
  inheritedAuth: AuthConfig;
}

const CURRENT_SCHEMA_VERSION = 1;

const DEFAULT_GITIGNORE = `# LocalPost local-only runtime files (do not commit sensitive session/history data)
history.json
cookies.json
*.tmp.*
*.corrupt.*
`;

export class LocalRepository {
  private readonly queue = new WriteQueue();
  private readonly listeners = new Set<(kind: RepositoryChangeKind) => void>();
  private readonly historyLimit: number;
  private readonly onCorruptFile?: (backupPath: string) => void;

  constructor(
    private readonly rootDir: string,
    private readonly secrets: SecretStore,
    options: RepositoryOptions = {},
  ) {
    this.historyLimit = options.historyLimit ?? 200;
    this.onCorruptFile = options.onCorruptFile;
  }

  getRootDir(): string {
    return this.rootDir;
  }

  onDidChange(listener: (kind: RepositoryChangeKind) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(kind: RepositoryChangeKind): void {
    for (const listener of this.listeners) {
      try {
        listener(kind);
      } catch {
        // Keep other listeners working
      }
    }
  }

  async init(): Promise<void> {
    await fs.mkdir(this.collectionsDir(), { recursive: true });
    await fs.mkdir(this.environmentsDir(), { recursive: true });

    const gitignorePath = path.join(this.rootDir, '.gitignore');
    try {
      await fs.access(gitignorePath);
    } catch {
      await fs.writeFile(gitignorePath, DEFAULT_GITIGNORE, 'utf8');
    }

    const meta = await this.readMeta();
    if (meta.schemaVersion < CURRENT_SCHEMA_VERSION) {
      meta.schemaVersion = CURRENT_SCHEMA_VERSION;
      await this.writeMeta(meta);
    }
  }

  private metaPath(): string {
    return path.join(this.rootDir, 'meta.json');
  }

  private globalsPath(): string {
    return path.join(this.rootDir, 'globals.json');
  }

  private historyPath(): string {
    return path.join(this.rootDir, 'history.json');
  }

  private cookiesPath(): string {
    return path.join(this.rootDir, 'cookies.json');
  }

  private collectionsDir(): string {
    return path.join(this.rootDir, 'collections');
  }

  private environmentsDir(): string {
    return path.join(this.rootDir, 'environments');
  }

  private collectionPath(id: string): string {
    return path.join(this.collectionsDir(), `${safeId(id)}.json`);
  }

  private environmentPath(id: string): string {
    return path.join(this.environmentsDir(), `${safeId(id)}.json`);
  }

  private secretKey(scope: string, variableId: string): string {
    return `localpost:secret:${scope}:${variableId}`;
  }

  private async readSafe<T>(filePath: string, fallback: T): Promise<T> {
    const res = await readJsonSafe<T>(filePath, fallback);
    if (res.corruptedBackupPath && this.onCorruptFile) {
      this.onCorruptFile(res.corruptedBackupPath);
    }
    return res.data;
  }

  private async readMeta(): Promise<StorageMeta> {
    return this.readSafe<StorageMeta>(this.metaPath(), {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      activeEnvironmentId: null,
    });
  }

  private async writeMeta(meta: StorageMeta): Promise<void> {
    await writeJsonAtomic(this.metaPath(), meta);
  }

  // ---------- Collections ----------

  private collectionSecretScope(collectionId: string): string {
    return `col:${collectionId}`;
  }

  private async readCollectionRaw(collectionId: string): Promise<Collection | undefined> {
    const filePath = this.collectionPath(collectionId);
    const res = await readJsonSafe<Collection | null>(filePath, null);
    if (res.corruptedBackupPath && this.onCorruptFile) {
      this.onCorruptFile(res.corruptedBackupPath);
    }
    return res.data ?? undefined;
  }

  async listCollections(): Promise<Collection[]> {
    await fs.mkdir(this.collectionsDir(), { recursive: true });
    const files = await fs.readdir(this.collectionsDir());
    const jsonFiles = files.filter((f) => f.endsWith('.json') && !f.includes('.tmp.') && !f.includes('.corrupt.'));
    const collections: Collection[] = [];

    for (const file of jsonFiles) {
      const fullPath = path.join(this.collectionsDir(), file);
      const col = await this.readSafe<Collection | null>(fullPath, null);
      if (col && col.id && col.name) {
        col.variables = await this.hydrateVariables(
          this.collectionSecretScope(col.id),
          col.variables ?? [],
        );
        collections.push(col);
      }
    }

    return collections.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getCollection(collectionId: string): Promise<Collection | undefined> {
    const col = await this.readCollectionRaw(collectionId);
    if (!col) return undefined;
    col.variables = await this.hydrateVariables(
      this.collectionSecretScope(col.id),
      col.variables ?? [],
    );
    return col;
  }

  async createCollection(name: string, description = ''): Promise<Collection> {
    const now = new Date().toISOString();
    const collection: Collection = {
      id: crypto.randomUUID(),
      name: name.trim() || 'Untitled Collection',
      description,
      auth: { type: 'none' },
      variables: [],
      items: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.saveCollection(collection);
    return collection;
  }

  async saveCollection(collection: Collection): Promise<void> {
    const filePath = this.collectionPath(collection.id);
    const scope = this.collectionSecretScope(collection.id);
    await this.queue.enqueue(filePath, async () => {
      const previous = await this.readSafe<Collection | null>(filePath, null);
      const prevSecretIds = new Set(
        (previous?.variables ?? []).filter((v) => v.secret).map((v) => v.id),
      );
      const nextVars = collection.variables ?? [];
      const nextSecretIds = new Set(
        nextVars.filter((v) => v.secret).map((v) => v.id),
      );

      for (const removedId of prevSecretIds) {
        if (!nextSecretIds.has(removedId)) {
          await this.secrets.delete(this.secretKey(scope, removedId));
        }
      }

      const sanitizedVars = await this.extractSecrets(scope, nextVars);
      const toPersist: Collection = {
        ...collection,
        variables: sanitizedVars,
        updatedAt: new Date().toISOString(),
      };
      collection.updatedAt = toPersist.updatedAt;
      await writeJsonAtomic(filePath, toPersist);
    });
    this.emit('collections');
  }

  async updateCollectionSettings(
    collectionId: string,
    patch: {
      name?: string;
      description?: string;
      auth: AuthConfig;
      variables: VariableItem[];
    },
  ): Promise<Collection | undefined> {
    const filePath = this.collectionPath(collectionId);
    const scope = this.collectionSecretScope(collectionId);
    let updated: Collection | undefined;

    await this.queue.enqueue(filePath, async () => {
      const existing = await this.readCollectionRaw(collectionId);
      if (!existing) return;

      const prevSecretIds = new Set(
        (existing.variables ?? []).filter((v) => v.secret).map((v) => v.id),
      );
      const nextSecretIds = new Set(
        patch.variables.filter((v) => v.secret).map((v) => v.id),
      );
      for (const removedId of prevSecretIds) {
        if (!nextSecretIds.has(removedId)) {
          await this.secrets.delete(this.secretKey(scope, removedId));
        }
      }

      const sanitizedVars = await this.extractSecrets(scope, patch.variables);
      const nextCol: Collection = {
        ...existing,
        name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
        description: patch.description !== undefined ? patch.description : existing.description,
        auth: structuredClone(patch.auth),
        variables: sanitizedVars,
        updatedAt: new Date().toISOString(),
      };
      await writeJsonAtomic(filePath, nextCol);
      updated = {
        ...nextCol,
        variables: structuredClone(patch.variables),
      };
    });

    if (updated) {
      this.emit('collections');
    }
    return updated;
  }

  async updateFolderAuth(
    collectionId: string,
    folderId: string,
    auth: AuthConfig,
  ): Promise<boolean> {
    const filePath = this.collectionPath(collectionId);
    let changed = false;
    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      const folder = findFolderById(col.items, folderId);
      if (!folder) return;
      folder.auth = structuredClone(auth);
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
      changed = true;
    });
    if (changed) {
      this.emit('collections');
    }
    return changed;
  }

  getFolderWithParentAuth(
    collection: Collection,
    folderId: string,
  ): { folder: FolderItem; parentAuth: AuthConfig } | undefined {
    const walk = (
      items: CollectionItem[],
      inheritedAuth: AuthConfig,
    ): { folder: FolderItem; parentAuth: AuthConfig } | undefined => {
      for (const item of items) {
        if (item.type === 'folder') {
          if (item.id === folderId) {
            return { folder: item, parentAuth: inheritedAuth };
          }
          const nextAuth =
            item.auth && item.auth.type !== 'inherit' ? item.auth : inheritedAuth;
          const nested = walk(item.items, nextAuth);
          if (nested) return nested;
        }
      }
      return undefined;
    };

    const baseAuth: AuthConfig =
      collection.auth && collection.auth.type !== 'inherit'
        ? collection.auth
        : { type: 'none' };
    return walk(collection.items, baseAuth);
  }

  async renameCollection(collectionId: string, newName: string): Promise<void> {
    const filePath = this.collectionPath(collectionId);
    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      col.name = newName.trim() || col.name;
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });
    this.emit('collections');
  }

  async duplicateCollection(collectionId: string): Promise<Collection | undefined> {
    const original = await this.getCollection(collectionId);
    if (!original) return undefined;
    const now = new Date().toISOString();
    const cloned: Collection = {
      ...structuredClone(original),
      id: crypto.randomUUID(),
      name: `${original.name} (Copy)`,
      variables: (original.variables ?? []).map((v) => ({
        ...v,
        id: crypto.randomUUID(),
      })),
      items: reIdItems(structuredClone(original.items)),
      createdAt: now,
      updatedAt: now,
    };
    await this.saveCollection(cloned);
    return cloned;
  }

  async deleteCollection(collectionId: string): Promise<void> {
    const filePath = this.collectionPath(collectionId);
    const scope = this.collectionSecretScope(collectionId);
    await this.queue.enqueue(filePath, async () => {
      const existing = await this.readSafe<Collection | null>(filePath, null);
      if (existing) {
        for (const v of existing.variables ?? []) {
          if (v.secret) {
            await this.secrets.delete(this.secretKey(scope, v.id));
          }
        }
      }
      try {
        await fs.unlink(filePath);
      } catch {
        // already removed
      }
    });
    this.emit('collections');
  }

  async createFolder(
    collectionId: string,
    folderName: string,
    parentFolderId?: string,
  ): Promise<FolderItem> {
    const folder: FolderItem = {
      type: 'folder',
      id: crypto.randomUUID(),
      name: folderName.trim() || 'New Folder',
      auth: { type: 'inherit' },
      items: [],
    };
    const filePath = this.collectionPath(collectionId);
    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) {
        throw new Error(`Collection ${collectionId} not found`);
      }
      if (parentFolderId) {
        const parent = findFolderById(col.items, parentFolderId);
        if (!parent) {
          throw new Error(`Folder ${parentFolderId} not found`);
        }
        parent.items.push(folder);
      } else {
        col.items.push(folder);
      }
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });
    this.emit('collections');
    return folder;
  }

  async saveRequestToCollection(
    collectionId: string,
    request: ApiRequest,
    folderId?: string,
  ): Promise<RequestItem> {
    const filePath = this.collectionPath(collectionId);
    let savedItem!: RequestItem;

    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) {
        throw new Error(`Collection ${collectionId} not found`);
      }
      const existing = findRequestItemById(col.items, request.id);
      if (existing) {
        existing.request = structuredClone(request);
        savedItem = existing;
      } else {
        const item: RequestItem = {
          type: 'request',
          id: request.id,
          request: structuredClone(request),
        };
        if (folderId) {
          const folder = findFolderById(col.items, folderId);
          if (!folder) {
            throw new Error(`Folder ${folderId} not found`);
          }
          folder.items.push(item);
        } else {
          col.items.push(item);
        }
        savedItem = item;
      }
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });

    this.emit('collections');
    return savedItem;
  }

  async renameFolder(
    collectionId: string,
    folderId: string,
    newName: string,
  ): Promise<void> {
    const filePath = this.collectionPath(collectionId);
    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      const folder = findFolderById(col.items, folderId);
      if (!folder) return;
      folder.name = newName.trim() || folder.name;
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });
    this.emit('collections');
  }

  async renameRequest(
    collectionId: string,
    requestId: string,
    newName: string,
  ): Promise<void> {
    const filePath = this.collectionPath(collectionId);
    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      const item = findRequestItemById(col.items, requestId);
      if (!item) return;
      item.request.name = newName.trim() || item.request.name;
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });
    this.emit('collections');
  }

  async duplicateRequest(
    collectionId: string,
    requestId: string,
  ): Promise<ApiRequest | undefined> {
    const filePath = this.collectionPath(collectionId);
    let duplicated: ApiRequest | undefined;

    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      const container = findParentList(col.items, requestId);
      if (!container) return;
      const idx = container.findIndex((i) => i.id === requestId);
      if (idx === -1) return;
      const source = container[idx];
      if (source.type !== 'request') return;

      const copyId = crypto.randomUUID();
      const clonedReq: ApiRequest = {
        ...structuredClone(source.request),
        id: copyId,
        name: `${source.request.name} (Copy)`,
      };
      container.splice(idx + 1, 0, {
        type: 'request',
        id: copyId,
        request: clonedReq,
      });
      duplicated = clonedReq;
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });

    if (duplicated) {
      this.emit('collections');
    }
    return duplicated;
  }

  async duplicateFolder(
    collectionId: string,
    folderId: string,
  ): Promise<FolderItem | undefined> {
    const filePath = this.collectionPath(collectionId);
    let duplicated: FolderItem | undefined;

    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      const container = findParentList(col.items, folderId);
      if (!container) return;
      const idx = container.findIndex((i) => i.id === folderId);
      if (idx === -1) return;
      const source = container[idx];
      if (source.type !== 'folder') return;

      const clonedFolder: FolderItem = {
        type: 'folder',
        id: crypto.randomUUID(),
        name: `${source.name} (Copy)`,
        auth: structuredClone(source.auth),
        items: reIdItems(structuredClone(source.items)),
      };
      container.splice(idx + 1, 0, clonedFolder);
      duplicated = clonedFolder;
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });

    if (duplicated) {
      this.emit('collections');
    }
    return duplicated;
  }

  async deleteItem(collectionId: string, itemId: string): Promise<void> {
    const filePath = this.collectionPath(collectionId);
    await this.queue.enqueue(filePath, async () => {
      const col = await this.readCollectionRaw(collectionId);
      if (!col) return;
      removeItemById(col.items, itemId);
      col.updatedAt = new Date().toISOString();
      await writeJsonAtomic(filePath, col);
    });
    this.emit('collections');
  }

  async moveCollectionItem(
    source: { collectionId: string; itemId: string },
    target: { collectionId: string; targetFolderId?: string; beforeItemId?: string },
  ): Promise<boolean> {
    if (source.collectionId === target.collectionId) {
      if (source.itemId === target.targetFolderId || source.itemId === target.beforeItemId) {
        return false;
      }
      const filePath = this.collectionPath(source.collectionId);
      let moved = false;
      await this.queue.enqueue(filePath, async () => {
        const col = await this.readCollectionRaw(source.collectionId);
        if (!col) return;

        const sourceParent = findParentList(col.items, source.itemId);
        if (!sourceParent) return;
        const sourceIdx = sourceParent.findIndex((i) => i.id === source.itemId);
        if (sourceIdx === -1) return;
        const item = sourceParent[sourceIdx];

        if (item.type === 'folder') {
          if (
            target.targetFolderId &&
            (target.targetFolderId === item.id || containsItemId(item.items, target.targetFolderId))
          ) {
            return;
          }
          if (
            target.beforeItemId &&
            (target.beforeItemId === item.id || containsItemId(item.items, target.beforeItemId))
          ) {
            return;
          }
        }

        const destList = target.targetFolderId
          ? findFolderById(col.items, target.targetFolderId)?.items
          : col.items;
        if (!destList) return;

        sourceParent.splice(sourceIdx, 1);

        if (target.beforeItemId) {
          const destIdx = destList.findIndex((i) => i.id === target.beforeItemId);
          if (destIdx !== -1) {
            destList.splice(destIdx, 0, item);
          } else {
            destList.push(item);
          }
        } else {
          destList.push(item);
        }

        col.updatedAt = new Date().toISOString();
        await writeJsonAtomic(filePath, col);
        moved = true;
      });
      if (moved) this.emit('collections');
      return moved;
    }

    // Cross-collection move: lock in deterministic sorted collection-ID order to avoid deadlock
    const [firstId, secondId] =
      source.collectionId < target.collectionId
        ? [source.collectionId, target.collectionId]
        : [target.collectionId, source.collectionId];
    let moved = false;

    await this.queue.enqueue(this.collectionPath(firstId), async () => {
      await this.queue.enqueue(this.collectionPath(secondId), async () => {
        const srcCol = await this.readCollectionRaw(source.collectionId);
        const dstCol = await this.readCollectionRaw(target.collectionId);
        if (!srcCol || !dstCol) return;

        const sourceParent = findParentList(srcCol.items, source.itemId);
        if (!sourceParent) return;
        const sourceIdx = sourceParent.findIndex((i) => i.id === source.itemId);
        if (sourceIdx === -1) return;

        const destList = target.targetFolderId
          ? findFolderById(dstCol.items, target.targetFolderId)?.items
          : dstCol.items;
        if (!destList) return;

        const [item] = sourceParent.splice(sourceIdx, 1);
        if (target.beforeItemId) {
          const destIdx = destList.findIndex((i) => i.id === target.beforeItemId);
          if (destIdx !== -1) {
            destList.splice(destIdx, 0, item);
          } else {
            destList.push(item);
          }
        } else {
          destList.push(item);
        }

        const now = new Date().toISOString();
        srcCol.updatedAt = now;
        dstCol.updatedAt = now;
        await writeJsonAtomic(this.collectionPath(source.collectionId), srcCol);
        await writeJsonAtomic(this.collectionPath(target.collectionId), dstCol);
        moved = true;
      });
    });

    if (moved) this.emit('collections');
    return moved;
  }

  findRequest(collection: Collection, requestId: string): FoundRequestResult | undefined {
    const walk = (
      items: CollectionItem[],
      folderId: string | undefined,
      folderPath: string[],
      inheritedAuth: AuthConfig,
    ): FoundRequestResult | undefined => {
      for (const item of items) {
        if (item.type === 'request' && item.id === requestId) {
          return {
            collection,
            item,
            request: item.request,
            folderId,
            folderPath,
            inheritedAuth,
          };
        }
        if (item.type === 'folder') {
          const nextAuth =
            item.auth && item.auth.type !== 'inherit'
              ? item.auth
              : inheritedAuth;
          const found = walk(
            item.items,
            item.id,
            [...folderPath, item.name],
            nextAuth,
          );
          if (found) return found;
        }
      }
      return undefined;
    };

    const baseAuth: AuthConfig =
      collection.auth && collection.auth.type !== 'inherit'
        ? collection.auth
        : { type: 'none' };
    return walk(collection.items, undefined, [], baseAuth);
  }

  async listCollectionTargets(): Promise<CollectionTargetOption[]> {
    const collections = await this.listCollections();
    const targets: CollectionTargetOption[] = [];

    const walkFolders = (
      col: Collection,
      items: CollectionItem[],
      prefix: string[],
    ): void => {
      for (const item of items) {
        if (item.type === 'folder') {
          const nextPath = [...prefix, item.name];
          targets.push({
            collectionId: col.id,
            collectionName: col.name,
            folderId: item.id,
            folderPath: nextPath,
            label: `${col.name} / ${nextPath.join(' / ')}`,
          });
          walkFolders(col, item.items, nextPath);
        }
      }
    };

    for (const col of collections) {
      targets.push({
        collectionId: col.id,
        collectionName: col.name,
        folderPath: [],
        label: col.name,
      });
      walkFolders(col, col.items, []);
    }

    return targets;
  }

  // ---------- Environments & Globals ----------

  async getActiveEnvironmentId(): Promise<string | null> {
    const meta = await this.readMeta();
    return meta.activeEnvironmentId ?? null;
  }

  async setActiveEnvironmentId(envId: string | null): Promise<void> {
    await this.queue.enqueue(this.metaPath(), async () => {
      const meta = await this.readMeta();
      meta.activeEnvironmentId = envId;
      await this.writeMeta(meta);
    });
    this.emit('environments');
  }

  async listEnvironments(): Promise<Environment[]> {
    await fs.mkdir(this.environmentsDir(), { recursive: true });
    const files = await fs.readdir(this.environmentsDir());
    const jsonFiles = files.filter((f) => f.endsWith('.json') && !f.includes('.tmp.') && !f.includes('.corrupt.'));
    const envs: Environment[] = [];

    for (const file of jsonFiles) {
      const fullPath = path.join(this.environmentsDir(), file);
      const env = await this.readSafe<Environment | null>(fullPath, null);
      if (env && env.id && env.name) {
        env.variables = await this.hydrateVariables(env.id, env.variables ?? []);
        envs.push(env);
      }
    }

    return envs.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getEnvironment(envId: string): Promise<Environment | undefined> {
    const filePath = this.environmentPath(envId);
    const res = await readJsonSafe<Environment | null>(filePath, null);
    if (res.corruptedBackupPath && this.onCorruptFile) {
      this.onCorruptFile(res.corruptedBackupPath);
    }
    if (!res.data) return undefined;
    res.data.variables = await this.hydrateVariables(envId, res.data.variables ?? []);
    return res.data;
  }

  async getActiveEnvironment(): Promise<Environment | undefined> {
    const activeId = await this.getActiveEnvironmentId();
    if (!activeId) return undefined;
    return this.getEnvironment(activeId);
  }

  async createEnvironment(name: string): Promise<Environment> {
    const now = new Date().toISOString();
    const env: Environment = {
      id: crypto.randomUUID(),
      name: name.trim() || 'New Environment',
      variables: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.saveEnvironment(env);
    return env;
  }

  async saveEnvironment(env: Environment): Promise<void> {
    const filePath = this.environmentPath(env.id);
    await this.queue.enqueue(filePath, async () => {
      const previous = await this.readSafe<Environment | null>(filePath, null);
      const prevSecretIds = new Set(
        (previous?.variables ?? []).filter((v) => v.secret).map((v) => v.id),
      );
      const nextSecretIds = new Set(
        env.variables.filter((v) => v.secret).map((v) => v.id),
      );

      for (const removedId of prevSecretIds) {
        if (!nextSecretIds.has(removedId)) {
          await this.secrets.delete(this.secretKey(env.id, removedId));
        }
      }

      const sanitizedVars = await this.extractSecrets(env.id, env.variables);
      const toPersist: Environment = {
        ...env,
        variables: sanitizedVars,
        updatedAt: new Date().toISOString(),
      };
      await writeJsonAtomic(filePath, toPersist);
    });
    this.emit('environments');
  }

  async duplicateEnvironment(envId: string): Promise<Environment | undefined> {
    const original = await this.getEnvironment(envId);
    if (!original) return undefined;
    const now = new Date().toISOString();
    const copy: Environment = {
      id: crypto.randomUUID(),
      name: `${original.name} (Copy)`,
      variables: original.variables.map((v) => ({
        ...v,
        id: crypto.randomUUID(),
      })),
      createdAt: now,
      updatedAt: now,
    };
    await this.saveEnvironment(copy);
    return copy;
  }

  async deleteEnvironment(envId: string): Promise<void> {
    const filePath = this.environmentPath(envId);
    await this.queue.enqueue(filePath, async () => {
      const existing = await this.readSafe<Environment | null>(filePath, null);
      if (existing) {
        for (const v of existing.variables ?? []) {
          if (v.secret) {
            await this.secrets.delete(this.secretKey(envId, v.id));
          }
        }
      }
      try {
        await fs.unlink(filePath);
      } catch {
        // ignore if already gone
      }
    });

    const activeId = await this.getActiveEnvironmentId();
    if (activeId === envId) {
      await this.setActiveEnvironmentId(null);
    } else {
      this.emit('environments');
    }
  }

  async getGlobals(): Promise<VariableItem[]> {
    const vars = await this.readSafe<VariableItem[]>(this.globalsPath(), []);
    return this.hydrateVariables('globals', vars);
  }

  async saveGlobals(variables: VariableItem[]): Promise<void> {
    const filePath = this.globalsPath();
    await this.queue.enqueue(filePath, async () => {
      const prev = await this.readSafe<VariableItem[]>(filePath, []);
      const prevSecretIds = new Set(prev.filter((v) => v.secret).map((v) => v.id));
      const nextSecretIds = new Set(variables.filter((v) => v.secret).map((v) => v.id));

      for (const removedId of prevSecretIds) {
        if (!nextSecretIds.has(removedId)) {
          await this.secrets.delete(this.secretKey('globals', removedId));
        }
      }

      const sanitized = await this.extractSecrets('globals', variables);
      await writeJsonAtomic(filePath, sanitized);
    });
    this.emit('environments');
  }

  async applyVariableMutations(mutations: {
    environmentUpdates: Record<string, string | null>;
    globalUpdates: Record<string, string | null>;
  }): Promise<void> {
    const envEntries = Object.entries(mutations.environmentUpdates);
    let envChanged = false;

    if (envEntries.length > 0) {
      const activeId = await this.getActiveEnvironmentId();
      if (activeId) {
        const filePath = this.environmentPath(activeId);
        await this.queue.enqueue(filePath, async () => {
          const res = await readJsonSafe<Environment | null>(filePath, null);
          if (!res.data) return;
          const activeEnv = res.data;
          activeEnv.variables = await this.hydrateVariables(activeId, activeEnv.variables ?? []);

          const prevSecretIds = new Set(
            activeEnv.variables.filter((v) => v.secret).map((v) => v.id),
          );

          for (const [key, val] of envEntries) {
            if (val === null) {
              activeEnv.variables = activeEnv.variables.filter((v) => v.key !== key);
            } else {
              const existing = activeEnv.variables.find((v) => v.key === key);
              if (existing) {
                existing.value = val;
                existing.enabled = true;
              } else {
                activeEnv.variables.push({
                  id: crypto.randomUUID(),
                  key,
                  value: val,
                  enabled: true,
                });
              }
            }
          }

          const nextSecretIds = new Set(
            activeEnv.variables.filter((v) => v.secret).map((v) => v.id),
          );
          for (const removedId of prevSecretIds) {
            if (!nextSecretIds.has(removedId)) {
              await this.secrets.delete(this.secretKey(activeId, removedId));
            }
          }

          const sanitizedVars = await this.extractSecrets(activeId, activeEnv.variables);
          await writeJsonAtomic(filePath, {
            ...activeEnv,
            variables: sanitizedVars,
            updatedAt: new Date().toISOString(),
          });
          envChanged = true;
        });
      }
    }

    const globalEntries = Object.entries(mutations.globalUpdates);
    if (globalEntries.length > 0) {
      const filePath = this.globalsPath();
      await this.queue.enqueue(filePath, async () => {
        const rawGlobals = await this.readSafe<VariableItem[]>(filePath, []);
        const globals = await this.hydrateVariables('globals', rawGlobals);
        const prevSecretIds = new Set(globals.filter((v) => v.secret).map((v) => v.id));

        for (const [key, val] of globalEntries) {
          if (val === null) {
            const idx = globals.findIndex((v) => v.key === key);
            if (idx !== -1) globals.splice(idx, 1);
          } else {
            const existing = globals.find((v) => v.key === key);
            if (existing) {
              existing.value = val;
              existing.enabled = true;
            } else {
              globals.push({
                id: crypto.randomUUID(),
                key,
                value: val,
                enabled: true,
              });
            }
          }
        }

        const nextSecretIds = new Set(globals.filter((v) => v.secret).map((v) => v.id));
        for (const removedId of prevSecretIds) {
          if (!nextSecretIds.has(removedId)) {
            await this.secrets.delete(this.secretKey('globals', removedId));
          }
        }

        const sanitized = await this.extractSecrets('globals', globals);
        await writeJsonAtomic(filePath, sanitized);
        envChanged = true;
      });
    }

    if (envChanged) {
      this.emit('environments');
    }
  }

  async upsertVariable(params: {
    scope: 'environment' | 'globals' | 'collection';
    collectionId?: string;
    key: string;
    value: string;
    secret?: boolean;
  }): Promise<boolean> {
    const key = params.key.trim();
    if (!key) return false;

    const applyUpsert = (vars: VariableItem[]): void => {
      const existing = vars.find((v) => v.key === key);
      if (existing) {
        existing.value = params.value;
        existing.enabled = true;
        if (params.secret !== undefined) {
          existing.secret = params.secret;
        }
      } else {
        vars.push({
          id: crypto.randomUUID(),
          key,
          value: params.value,
          enabled: true,
          secret: Boolean(params.secret),
        });
      }
    };

    if (params.scope === 'environment') {
      const activeId = await this.getActiveEnvironmentId();
      if (!activeId) return false;
      const env = await this.getEnvironment(activeId);
      if (!env) return false;
      applyUpsert(env.variables);
      await this.saveEnvironment(env);
      return true;
    }

    if (params.scope === 'globals') {
      const globals = await this.getGlobals();
      applyUpsert(globals);
      await this.saveGlobals(globals);
      return true;
    }

    if (params.scope === 'collection') {
      if (!params.collectionId) return false;
      const col = await this.getCollection(params.collectionId);
      if (!col) return false;
      const nextVars = structuredClone(col.variables ?? []);
      applyUpsert(nextVars);
      await this.updateCollectionSettings(col.id, {
        auth: col.auth,
        variables: nextVars,
      });
      return true;
    }

    return false;
  }

  private async extractSecrets(
    scope: string,
    variables: VariableItem[],
  ): Promise<VariableItem[]> {
    const out: VariableItem[] = [];
    for (const v of variables) {
      if (v.secret) {
        await this.secrets.set(this.secretKey(scope, v.id), v.value);
        out.push({ ...v, value: '' });
      } else {
        out.push({ ...v });
      }
    }
    return out;
  }

  private async hydrateVariables(
    scope: string,
    variables: VariableItem[],
  ): Promise<VariableItem[]> {
    const out: VariableItem[] = [];
    for (const v of variables) {
      if (v.secret) {
        const stored = await this.secrets.get(this.secretKey(scope, v.id));
        out.push({ ...v, value: stored ?? v.value ?? '' });
      } else {
        out.push({ ...v });
      }
    }
    return out;
  }

  // ---------- History ----------

  async listHistory(): Promise<HistoryEntry[]> {
    return this.readSafe<HistoryEntry[]>(this.historyPath(), []);
  }

  async appendHistory(entry: HistoryEntry): Promise<void> {
    const filePath = this.historyPath();
    await this.queue.enqueue(filePath, async () => {
      const current = await this.readSafe<HistoryEntry[]>(filePath, []);
      current.unshift(entry);
      if (current.length > this.historyLimit) {
        current.length = this.historyLimit;
      }
      await writeJsonAtomic(filePath, current);
    });
    this.emit('history');
  }

  async clearHistory(): Promise<void> {
    const filePath = this.historyPath();
    await this.queue.enqueue(filePath, async () => {
      await writeJsonAtomic(filePath, []);
    });
    this.emit('history');
  }

  // ---------- Cookies ----------

  async listCookies(): Promise<CookieRecord[]> {
    return this.readSafe<CookieRecord[]>(this.cookiesPath(), []);
  }

  async saveCookies(cookies: CookieRecord[]): Promise<void> {
    const filePath = this.cookiesPath();
    await this.queue.enqueue(filePath, async () => {
      await writeJsonAtomic(filePath, cookies);
    });
    this.emit('cookies');
  }

  async clearCookies(): Promise<void> {
    await this.saveCookies([]);
  }
}

function safeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Invalid identifier');
  }
  return cleaned;
}

function findFolderById(items: CollectionItem[], folderId: string): FolderItem | undefined {
  for (const item of items) {
    if (item.type === 'folder') {
      if (item.id === folderId) return item;
      const nested = findFolderById(item.items, folderId);
      if (nested) return nested;
    }
  }
  return undefined;
}

function findRequestItemById(
  items: CollectionItem[],
  requestId: string,
): RequestItem | undefined {
  for (const item of items) {
    if (item.type === 'request' && item.id === requestId) {
      return item;
    }
    if (item.type === 'folder') {
      const nested = findRequestItemById(item.items, requestId);
      if (nested) return nested;
    }
  }
  return undefined;
}

function findParentList(
  items: CollectionItem[],
  targetId: string,
): CollectionItem[] | undefined {
  for (const item of items) {
    if (item.id === targetId) return items;
    if (item.type === 'folder') {
      const found = findParentList(item.items, targetId);
      if (found) return found;
    }
  }
  return undefined;
}

function removeItemById(items: CollectionItem[], targetId: string): boolean {
  const idx = items.findIndex((i) => i.id === targetId);
  if (idx !== -1) {
    items.splice(idx, 1);
    return true;
  }
  for (const item of items) {
    if (item.type === 'folder' && removeItemById(item.items, targetId)) {
      return true;
    }
  }
  return false;
}

function containsItemId(items: CollectionItem[], targetId: string): boolean {
  for (const item of items) {
    if (item.id === targetId) return true;
    if (item.type === 'folder' && containsItemId(item.items, targetId)) {
      return true;
    }
  }
  return false;
}

function reIdItems(items: CollectionItem[]): CollectionItem[] {
  return items.map((item) => {
    if (item.type === 'folder') {
      return {
        ...item,
        id: crypto.randomUUID(),
        items: reIdItems(item.items),
      };
    }
    const newId = crypto.randomUUID();
    return {
      type: 'request',
      id: newId,
      request: {
        ...item.request,
        id: newId,
      },
    };
  });
}
