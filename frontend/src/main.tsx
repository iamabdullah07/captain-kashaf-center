import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { warmPdfjsWorker } from './lib/pdfWarmup';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Boot the shared pdf.js worker early so the first PDF doesn't pay
// the worker initialisation cost.  Runs after the first render frame.
if (typeof requestIdleCallback === 'function') {
  requestIdleCallback(() => warmPdfjsWorker(), { timeout: 3000 });
} else {
  setTimeout(() => warmPdfjsWorker(), 500);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
