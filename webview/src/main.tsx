import React from 'react';
import { createRoot } from 'react-dom/client';
import { WebviewMode } from '../../src/shared/types';
import { RequestWorkbench } from './views/RequestWorkbench';
import { EnvironmentEditor } from './views/EnvironmentEditor';
import { CookieManager } from './views/CookieManager';
import { CollectionRunnerView } from './views/CollectionRunnerView';
import { CollectionSettingsView } from './views/CollectionSettingsView';
import './styles/theme.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  const mode = (rootEl.dataset.mode as WebviewMode | undefined) ?? 'request';
  const root = createRoot(rootEl);

  const App: React.FC = () => {
    switch (mode) {
      case 'environment':
        return <EnvironmentEditor />;
      case 'cookies':
        return <CookieManager />;
      case 'runner':
        return <CollectionRunnerView />;
      case 'collectionSettings':
        return <CollectionSettingsView />;
      default:
        return <RequestWorkbench />;
    }
  };

  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
