import { HostToWebviewMessage, WebviewToHostMessage } from '../../src/shared/types';

interface VsCodeWebviewApi {
  postMessage: (msg: WebviewToHostMessage) => void;
  getState: <T>() => T | undefined;
  setState: <T>(state: T) => void;
}

declare global {
  function acquireVsCodeApi(): VsCodeWebviewApi;
}

let cachedApi: VsCodeWebviewApi | undefined;

export function getVsCodeApi(): VsCodeWebviewApi {
  if (!cachedApi) {
    if (typeof acquireVsCodeApi === 'function') {
      cachedApi = acquireVsCodeApi();
    } else {
      cachedApi = {
        postMessage: () => undefined,
        getState: () => undefined,
        setState: () => undefined,
      };
    }
  }
  return cachedApi;
}

export function postToHost(message: WebviewToHostMessage): void {
  getVsCodeApi().postMessage(message);
}

export function subscribeHostMessages(
  handler: (message: HostToWebviewMessage) => void,
): () => void {
  const listener = (event: MessageEvent<HostToWebviewMessage>): void => {
    if (event.data && typeof event.data === 'object' && 'type' in event.data) {
      handler(event.data);
    }
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
