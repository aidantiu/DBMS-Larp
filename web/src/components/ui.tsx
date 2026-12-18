import { useRef, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, type ApiResponse } from '../lib/http';
import { AnimatePresence, motion } from 'motion/react';
import { usePreferences } from '../lib/preferences';
import { colors, mono, ui } from '../lib/styles';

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
      <Dialog.Overlay forceMount asChild><motion.div className={`fixed inset-0 z-40 ${colors.overlay}`} initial={animationsEnabled ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} /></Dialog.Overlay>
      <Dialog.Content {...focusReturn} forceMount asChild><motion.div className={`fixed z-[41] top-1/2 left-1/2 -translate-1/2 w-[min(720px,calc(100vw-32px))] max-h-[calc(100dvh-48px)] overflow-auto rounded-xl border p-6 shadow-[0_18px_70px_rgb(0_0_0/.3)] max-[600px]:w-[calc(100vw-16px)] max-[600px]:max-h-[calc(100dvh-24px)] max-[600px]:p-[18px] ${colors.menu} ${colors.text} ${colors.border}`} initial={animationsEnabled ? { opacity: 0, scale: .98 } : false} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: animationsEnabled ? .98 : 1 }}>
        <div className="flex items-center justify-between gap-5"><Dialog.Title className={`m-0 text-[22px] ${colors.ink}`}>{title}</Dialog.Title>
          <Dialog.Close className={ui.iconButton} aria-label="Close dialog"><Cross2Icon /></Dialog.Close>
        </div>
        <Dialog.Description className={`mt-2 mb-5 text-[13px] ${colors.muted}`}>{description}</Dialog.Description>
        {children}
      </motion.div></Dialog.Content>
    </Dialog.Portal>}
    </AnimatePresence>
  </Dialog.Root>;
}

export function ErrorState({ error, onRetry, title = 'Request failed' }: {
  error: unknown; onRetry?: () => void; title?: string;
}) {
  return <div className={`rounded-md border border-[#ff8993] light:border-[#b42336] p-3.5 ${colors.dangerSoft} ${colors.danger}`} role="alert">
    <strong>{title}</strong><p className="mt-1.5 mb-2.5 text-[13px] wrap-anywhere">{errorMessage(error)}</p>
    {onRetry && <button type="button" className={ui.secondaryButton} onClick={onRetry}><ReloadIcon />Retry read</button>}
  </div>;
}

export function TimingBadge({ response }: { response?: Pick<ApiResponse<unknown>, 'timing' | 'queryTimeMs'> }) {
  if (!response) return null;
  const db = response.timing.db ?? response.queryTimeMs;
  const total = response.timing.total;
  return <span className={`text-[10px] whitespace-nowrap ${mono} ${colors.muted}`} aria-label="Request timing">
    {db === null || db === undefined ? 'db unavailable' : `db ${db.toFixed(1)} ms`}
    {total === undefined ? '' : ` / total ${total.toFixed(1)} ms`}
  </span>;
}

export function LoadingRows({ label = 'Loading' }: { label?: string }) {
  return <div className="grid gap-3 p-5" role="status" aria-label={label}>
    <span className="sr-only">{label}</span><i className={`block h-4 w-[88%] rounded ${colors.selected}`} /><i className={`block h-4 w-[67%] rounded ${colors.selected}`} /><i className={`block h-4 w-[78%] rounded ${colors.selected}`} />
  </div>;
}
