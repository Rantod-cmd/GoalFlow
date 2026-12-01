import '@fontsource/manrope/400.css';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import { cssText } from '@goalflow/tokens';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { AuthProvider } from './auth/AuthProvider.tsx';
import { applyTheme, savedTheme } from './lib/theme.ts';
import './styles/app.css';

// Shared design tokens (light, plus dark when the system is in dark mode) as CSS variables.
const tokens = document.createElement('style');
tokens.textContent = cssText();
document.head.prepend(tokens);
// ?theme=light or ?theme=dark forces a theme for one visit (used for visual checks).
const forced = new URLSearchParams(window.location.search).get('theme');
applyTheme(forced === 'light' || forced === 'dark' ? forced : savedTheme());

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);
