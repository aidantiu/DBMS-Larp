import { useRef, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, type ApiResponse } from '../lib/http';
import { AnimatePresence, motion } from 'motion/react';
import { usePreferences } from '../lib/preferences';

export function useDialogFocusReturn() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (opener.current?.isConnected) opener.current.focus();
    },
  };
}

export function Modal({ open, onOpenChange, title, description, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode;
}) {
  const { animationsEnabled } = usePreferences();
  const focusReturn = useDialogFocusReturn();
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <AnimatePresence>
    {open && <Dialog.Portal forceMount>
      <Dialog.Overlay forceMount asChild><motion.div className="modal-overlay" initial={animationsEnabled ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} /></Dialog.Overlay>
      <Dialog.Content {...focusReturn} forceMount asChild><motion.div className="modal-content" initial={animationsEnabled ? { opacity: 0, scale: .98 } : false} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: animationsEnabled ? .98 : 1 }}>
        <div className="modal-heading"><Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon-button" aria-label="Close dialog"><Cross2Icon /></Dialog.Close>
        </div>
        <Dialog.Description className="muted modal-description">{description}</Dialog.Description>
        {children}
      </motion.div></Dialog.Content>
    </Dialog.Portal>}
    </AnimatePresence>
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
