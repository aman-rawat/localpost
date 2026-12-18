import { Environment } from '../../../src/shared/types';

export function resolveNextEnvSelection(params: {
  initialized: boolean;
  currentSelectedId: string | 'globals';
  incomingSelectedId: string | 'globals';
  forceSelect?: boolean;
  environments: Environment[];
}): string | 'globals' {
  const { initialized, currentSelectedId, incomingSelectedId, forceSelect, environments } = params;
  if (!initialized || forceSelect) {
    return incomingSelectedId;
  }
  if (currentSelectedId === 'globals') {
    return 'globals';
  }
  const stillExists = environments.some((e) => e.id === currentSelectedId);
  return stillExists ? currentSelectedId : incomingSelectedId;
}
