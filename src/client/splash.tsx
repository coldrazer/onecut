import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from './lib/I18nProvider';
import { SplashApp } from './SplashApp';
import { installGlobalErrorReporting } from './lib/telemetry';

installGlobalErrorReporting();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <I18nProvider>
        <SplashApp />
      </I18nProvider>
    </StrictMode>
  );
}
