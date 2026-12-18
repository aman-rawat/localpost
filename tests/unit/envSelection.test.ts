import { describe, it, expect } from 'vitest';
import { resolveNextEnvSelection } from '../../webview/src/views/envSelection';
import { Environment } from '../../src/shared/types';

const makeEnv = (id: string, name: string): Environment => ({
  id,
  name,
  variables: [],
  createdAt: '',
  updatedAt: '',
});

describe('envSelection', () => {
  it('preserves user local selection when background initEnvironments arrives after Save & Switch', () => {
    const envs = [makeEnv('env-a', 'A'), makeEnv('env-b', 'B')];
    // Simulate second initEnvironments arriving with host's saved env-a while user switched to env-b
    const next = resolveNextEnvSelection({
      initialized: true,
      currentSelectedId: 'env-b',
      incomingSelectedId: 'env-a',
      forceSelect: false,
      environments: envs,
    });
    expect(next).toBe('env-b');
  });

  it('honors host selectedId when forceSelect is true (openEnvironmentPanel, create, delete)', () => {
    const envs = [makeEnv('env-a', 'A'), makeEnv('env-c', 'C')];
    const next = resolveNextEnvSelection({
      initialized: true,
      currentSelectedId: 'env-a',
      incomingSelectedId: 'env-c',
      forceSelect: true,
      environments: envs,
    });
    expect(next).toBe('env-c');
  });

  it('falls back to globals when currentSelectedId was deleted', () => {
    const envs = [makeEnv('env-b', 'B')];
    const next = resolveNextEnvSelection({
      initialized: true,
      currentSelectedId: 'env-deleted',
      incomingSelectedId: 'globals',
      forceSelect: false,
      environments: envs,
    });
    expect(next).toBe('globals');
  });
});
