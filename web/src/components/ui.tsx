import type { ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, type ApiResponse } from '../lib/http';

export function Modal({ open, onOpenChange, title, description, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode;
}) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="modal-overlay" />
      <Dialog.Content className="modal-content">
        <div className="modal-heading"><Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon-button" aria-label="Close dialog"><Cross2Icon /></Dialog.Close>
        </div>
        <Dialog.Description className="muted modal-description">{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function ErrorState({ error, onRetry, title = 'Request failed' }: {
  error: unknown; onRetry?: () => void; title?: string;
}) {
  return <div className="error-state" role="alert">
    <strong>{title}</strong><p>{errorMessage(error)}</p>
    {onRetry && <button type="button" className="button secondary" onClick={onRetry}><ReloadIcon />Retry read</button>}
  </div>;
}

export function TimingBadge({ response }: { response?: Pick<ApiResponse<unknown>, 'timing' | 'queryTimeMs'> }) {
  if (!response) return null;
  const db = response.timing.db ?? response.queryTimeMs;
  const total = response.timing.total;
  return <span className="timing-badge mono" aria-label="Request timing">
    {db === null || db === undefined ? 'db unavailable' : `db ${db.toFixed(1)} ms`}
    {total === undefined ? '' : ` / total ${total.toFixed(1)} ms`}
  </span>;
}

export function LoadingRows({ label = 'Loading' }: { label?: string }) {
  return <div className="loading-rows" role="status" aria-label={label}>
    <span className="sr-only">{label}</span><i /><i /><i />
  </div>;
}
