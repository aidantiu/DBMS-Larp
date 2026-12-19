import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { PreferencesProvider } from './lib/preferences';
import { startDraftMocks } from './mocks/browser';
import './styles.css';
import { documentUtilities } from './lib/styles';

document.body.className = documentUtilities;

const isMock = import.meta.env.DEV && import.meta.env.VITE_ENABLE_DRAFT_MOCKS === 'true';
if (isMock) await startDraftMocks();

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 0, refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode><PreferencesProvider><QueryClientProvider client={client}><BrowserRouter><App isMock={isMock} /></BrowserRouter></QueryClientProvider></PreferencesProvider></StrictMode>,
);
