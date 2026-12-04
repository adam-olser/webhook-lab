import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource-variable/space-grotesk';
import { App } from './App';
import { ToastProvider } from './toast';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchInterval: 3000 } },
});
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
