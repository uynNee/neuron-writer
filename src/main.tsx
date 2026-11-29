import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Inter ships with the app (including Vietnamese), so text looks the same on every machine.
import '@fontsource-variable/inter';
import './styles/themes.css';
import { App } from './App';
import { LanguageProvider } from './i18n/LanguageProvider';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>
);
