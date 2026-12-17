import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';

export interface ReadJsonResult<T> {
  data: T;
  existed: boolean;
  corruptedBackupPath?: string;
}

export async function readJsonSafe<T>(
  filePath: string,
  fallback: T,
): Promise<ReadJsonResult<T>> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err: unknown) {
    if (isEnoent(err)) {
      return { data: structuredClone(fallback), existed: false };
    }
    throw err;
  }

  try {
    const parsed = JSON.parse(raw) as T;
    return { data: parsed, existed: true };
  } catch {
    const backupPath = `${filePath}.corrupt.${Date.now()}`;
    try {
      await fs.rename(filePath, backupPath);
    } catch {
      // Best-effort backup if file already moved
    }
    return {
      data: structuredClone(fallback),
      existed: false,
      corruptedBackupPath: backupPath,
    };
  }
}

export async function writeJsonAtomic(
  filePath: string,
  data: unknown,
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpName = `${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);
  const serialized = JSON.stringify(data, null, 2) + '\n';

  try {
    await fs.writeFile(tmpPath, serialized, 'utf8');
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    try {
      await fs.unlink(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export class WriteQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(() => task());
    const tracked = next.finally(() => {
      if (this.tails.get(key) === tracked) {
        this.tails.delete(key);
      }
    });
    this.tails.set(key, tracked);
    return next;
  }
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'ENOENT'
  );
}
