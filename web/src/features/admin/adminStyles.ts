import { colors, mono, ui } from '../../lib/styles';
import { adminUi } from './AdminLayout';

/** Literal Tailwind utilities for the benchmark console. Shared shell pieces live in `adminUi`. */

export type Tone = 'synthetic' | 'passed' | 'failed' | 'error' | 'running' | 'cancelled';

const tones: Record<Tone, string> = {
  synthetic: `${colors.warningSoft} ${colors.warning}`,
  passed: `${colors.successSoft} ${colors.success}`,
  failed: `${colors.dangerSoft} ${colors.danger}`,
  error: `${colors.dangerSoft} ${colors.danger}`,
  running: `${colors.selected} ${colors.ink}`,
  cancelled: `${colors.selected} ${colors.muted}`,
};

export function tag(tone: Tone): string {
  return `${adminUi.tag} ${tones[tone]}`;
}

/** Pressed buttons and links sink 1px; a transform, so nothing around them moves. */
const press = 'not-disabled:active:translate-y-px';
const smallButton = `h-8! min-h-8! px-3! py-0! [&_svg]:size-4! ${press}`;
const pre = `m-0 overflow-auto rounded-lg p-3 text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] ${mono} ${colors.composer} ${colors.ink}`;

export const admin = {
  page: 'max-w-[1280px]',
  /** Inputs on the left, results on the right; stacked at 1100px and below. */
  tool: 'grid grid-cols-[320px_minmax(0,1fr)] gap-6 max-[1101px]:grid-cols-[minmax(0,1fr)]',
  inputs: 'grid min-w-0 content-start gap-4',
  fields: 'grid min-w-0 content-start gap-3 max-[1101px]:grid-cols-2 max-[761px]:grid-cols-[minmax(0,1fr)]',
  field: 'grid min-w-0 content-start gap-2',
  label: `grid min-w-0 gap-2 text-xs leading-4 font-medium ${colors.text}`,
  input: adminUi.control,
  codeInput: `${adminUi.control} font-['IBM_Plex_Mono',monospace]!`,
  select: adminUi.control,
  readout: `flex min-h-9 min-w-0 items-center justify-between gap-3 self-end text-xs leading-4 font-medium ${colors.text}`,
  readoutValue: `min-w-0 text-right text-sm leading-5 font-normal ${colors.ink}`,
  primary: `${ui.button} h-9! min-h-9! w-full py-0! ${press} max-[1101px]:col-span-full`,
  fieldError: `m-0 text-xs leading-4 [overflow-wrap:anywhere] ${colors.danger}`,
  fullRow: 'col-span-full',
  lookup: `grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 border-t pt-4 max-[1101px]:max-w-[560px] max-[761px]:max-w-none ${colors.border}`,
  lookupButton: `${ui.secondaryButton} h-9! min-h-9! py-0! ${press}`,
  alert: `grid gap-2 rounded-lg p-3 text-sm leading-5 [overflow-wrap:anywhere] ${colors.warningSoft} ${colors.text}`,
  alertTitle: `font-semibold ${colors.warning}`,
  error: '[&>div]:p-3 [&_svg]:size-4! [&_button:not(:disabled):active]:translate-y-px',
  alertCopy: 'm-0 max-w-[70ch]',
  alertButton: `${ui.secondaryButton} ${smallButton} justify-self-start`,
  stack: 'grid gap-4',
  pair: 'grid gap-2',
  runLine: `flex flex-wrap items-center gap-x-4 gap-y-2 text-sm leading-5 [overflow-wrap:anywhere] [&>span]:min-w-0 ${colors.text}`,
  runId: `${mono} text-xs ${colors.ink}`,
  end: 'ml-auto',
  status: `m-0 text-sm leading-5 ${colors.ink}`,
  note: `m-0 max-w-[70ch] text-xs leading-4 ${colors.muted}`,
  noteWarn: `m-0 max-w-[70ch] text-xs leading-4 font-medium ${colors.warning}`,
  metrics: 'm-0 grid grid-cols-3 gap-4 max-[761px]:grid-cols-[minmax(0,1fr)]',
  metricLabel: `text-xs leading-4 font-medium ${colors.muted}`,
  metricValue: `m-0 mt-1 text-xl leading-7 font-semibold tabular-nums [overflow-wrap:anywhere] ${colors.ink}`,
  metricWaiting: `m-0 mt-1 text-xl leading-7 font-semibold tabular-nums [overflow-wrap:anywhere] ${colors.muted}`,
  actions: 'flex flex-wrap gap-2',
  secondary: `${ui.secondaryButton} ${smallButton}`,
  quiet: `${ui.quietButton} ${smallButton}`,
  final: `grid gap-3 border-t p-4 ${colors.border}`,
  blockHead: 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2',
  blockTitle: `m-0 text-sm leading-5 font-semibold ${colors.ink}`,
  emptyTitle: `m-0 text-sm leading-5 font-semibold ${colors.muted}`,
  meta: `m-0 flex flex-wrap gap-x-4 gap-y-1 text-xs leading-4 ${colors.muted}`,
  summary: `${pre} max-h-80`,
  plans: 'grid grid-cols-2 max-[761px]:grid-cols-[minmax(0,1fr)]',
  plan: `grid min-w-0 content-start gap-3 p-4 not-first:border-l max-[761px]:not-first:border-t max-[761px]:not-first:border-l-0 ${colors.border}`,
  planMode: `m-0 text-sm leading-5 ${colors.ink}`,
  planCall: `m-0 text-xs leading-4 [overflow-wrap:anywhere] ${mono} ${colors.muted}`,
  planTimings: `flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-4 tabular-nums ${colors.muted}`,
  planRaw: `${pre} max-h-96`,
  muted: `m-0 text-sm leading-5 ${colors.muted}`,
} as const;
