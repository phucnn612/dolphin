import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '@/app/App.jsx';
import '@/app/styles/index.css';
import AppProviders from './app/providers/AppProviders.jsx';
import ErrorBoundary from './shared/components/ErrorBoundary.jsx';
import { storageOperation } from './shared/utils/runtimeSafety';

// After a deploy, a tab still running the previous build asks for chunk files that no longer
// exist. Reload once to pick up the new build instead of leaving a broken page. Not during an
// exam: a reload there leaves fullscreen and is recorded as a violation, so the error shows instead.
const RELOADED_AT = 'dolphin:chunk-reload-at';
window.addEventListener('vite:preloadError', (event) => {
  if (location.pathname.startsWith('/student/exam/')) return;
  const last = Number(storageOperation('getItem', RELOADED_AT, undefined, globalThis.sessionStorage).value || 0);
  if (Date.now() - last < 10000) return; // the reload did not help: let the error surface
  storageOperation('setItem', RELOADED_AT, String(Date.now()), globalThis.sessionStorage);
  event.preventDefault();
  location.reload();
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary><AppProviders>
      <App />
    </AppProviders></ErrorBoundary>
  </React.StrictMode>,
);
