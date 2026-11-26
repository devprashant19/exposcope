/**
 * @module console/main
 * What: Browser entry point for the Exposcope Console: bundles the fonts (no CDN), global styles,
 *       and mounts the router.
 * Why: Fonts are self-hosted via @fontsource (Inter for UI, JetBrains Mono for numbers/code), latin
 *      subset only, so the console works fully offline from `exposcope ui`.
 * Data source: none.
 */
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './styles/global.css';
import './styles/components.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}
