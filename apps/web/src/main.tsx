import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/space-grotesk';
import { App } from './App';
import { redirectLegacyHash } from './navigation';
import { createQueryClient } from './query-client';
import { ToastProvider } from './toast';
import './styles.css';

redirectLegacyHash();
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
const client = createQueryClient();
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
