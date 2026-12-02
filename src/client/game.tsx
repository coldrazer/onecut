import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GameApp } from './GameApp';
import { I18nProvider } from './lib/I18nProvider';
import { installGlobalErrorReporting } from './lib/telemetry';

installGlobalErrorReporting();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <I18nProvider>
        <GameApp />
      </I18nProvider>
    </StrictMode>
  );
}
