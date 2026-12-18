import { colors, mono, ui } from '../../lib/styles';

/** Literal Tailwind utilities shared by the admin tools. */

const badgeBase = 'inline-block max-w-full rounded-md px-2 py-1 text-xs leading-4 font-medium normal-case [overflow-wrap:anywhere]';
const toolSection = 'min-w-0 py-6';
const field = `flex min-w-0 flex-col gap-1.5 text-xs leading-4 font-medium ${colors.text}`;
const control = `${ui.control} h-10! min-h-10! min-w-0 rounded-lg! py-0!`;
const formButton = `${ui.button} h-10! min-h-10! rounded-lg! py-0!`;
const hint = 'mt-2 mb-0 max-w-[90ch] text-xs leading-relaxed [overflow-wrap:anywhere]';

export type BadgeTone = 'synthetic' | 'passed' | 'failed' | 'error' | 'running';

const badgeTones: Record<BadgeTone, string> = {
  synthetic: `${colors.warningSoft} ${colors.warning}`,
  passed: `${colors.successSoft} ${colors.success}`,
  failed: `${colors.dangerSoft} ${colors.danger}`,
  error: `${colors.dangerSoft} ${colors.danger}`,
  running: `${colors.warningSoft} ${colors.warning}`,
};

export function badge(tone: BadgeTone): string {
  return `${badgeBase} ${badgeTones[tone]}`;
}

export const admin = {
  page: `mx-auto min-h-dvh max-w-[1360px] px-8 pb-8 max-[1100px]:px-6 max-[760px]:px-4 ${colors.surface} ${colors.text}`,
  header: `flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b py-2 ${colors.border}`,
  headerMain: 'flex min-w-0 items-center gap-2',
  headerActions: 'ml-auto flex shrink-0 items-center gap-2',
  pageTitle: `m-0 text-lg leading-6 font-semibold tracking-normal ${colors.ink}`,
  toolbarLink: `inline-flex min-h-8 items-center gap-2 rounded-lg px-2 text-xs font-medium no-underline hover:underline [&_svg]:size-4 [&_svg]:shrink-0 ${colors.accentText} ${colors.hoverSurface}`,
  panel: toolSection,
  inspector: `${toolSection} border-t ${colors.border}`,
  panelHead: 'mb-2 flex flex-wrap items-center gap-x-3 gap-y-2',
  panelTitle: `m-0 text-base leading-6 font-semibold tracking-normal ${colors.ink}`,
  panelCopy: `mt-0 mb-4 max-w-[70ch] text-[13px] leading-relaxed ${colors.muted}`,
  runForm: 'grid grid-cols-[minmax(140px,1fr)_minmax(220px,2fr)_minmax(100px,.7fr)_minmax(190px,1.3fr)_auto] items-end gap-3 max-[1100px]:grid-cols-2 max-[760px]:grid-cols-[minmax(0,1fr)]',
  explainForm: 'grid grid-cols-[minmax(160px,1fr)_minmax(240px,2fr)_minmax(175px,1fr)_minmax(175px,1fr)_auto] items-end gap-3 max-[1100px]:grid-cols-2 max-[760px]:grid-cols-[minmax(0,1fr)]',
  formButton: `${formButton} max-[1100px]:col-span-full max-[1100px]:justify-self-start`,
  readonlyValue: `flex h-10 min-w-0 items-center text-sm font-normal ${colors.ink}`,
  field,
  input: control,
  codeInput: `${control} font-['IBM_Plex_Mono',monospace]!`,
  select: control,
  fieldError: `${ui.fieldError} max-w-[90ch] [overflow-wrap:anywhere]`,
  hint: `${hint} ${colors.muted}`,
  hintStale: `${hint} font-medium ${colors.warning}`,
  hintMuted: `${hint} ${colors.muted}`,
  hintMono: `${hint} ${colors.muted} ${mono}`,
  alert: `mt-3 rounded-lg border px-4 py-3 ${colors.border} ${colors.warningSoft} ${colors.warning}`,
  alertCopy: 'mt-1.5 mb-2.5 max-w-[90ch] text-[13px] [overflow-wrap:anywhere]',
  alertButton: `${ui.secondaryButton} mt-0.5 rounded-lg!`,
  lookup: 'mt-4 flex max-w-[560px] items-end gap-3 max-[760px]:max-w-none max-[760px]:flex-col max-[760px]:items-stretch',
  lookupField: `${field} flex-1`,
  lookupButton: `${ui.secondaryButton} h-10! min-h-10! rounded-lg! py-0!`,
  runState: `mt-5 border-t pt-4 ${colors.border}`,
  runLine: `flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] [overflow-wrap:anywhere] [&>span]:min-w-0 ${colors.muted}`,
  runId: `${mono} text-xs ${colors.ink}`,
  status: `mt-3 mb-4 text-sm ${colors.ink}`,
  metrics: 'm-0 grid grid-cols-3 gap-6 max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-4',
  metricLabel: `text-xs leading-4 font-medium ${colors.muted}`,
  metricValue: `mt-1 mr-0 mb-0 ml-0 text-2xl leading-8 font-semibold tabular-nums [overflow-wrap:anywhere] ${colors.ink}`,
  metricWaiting: `mt-1 mr-0 mb-0 ml-0 text-2xl leading-8 font-semibold tabular-nums [overflow-wrap:anywhere] ${colors.muted}`,
  actions: 'mt-4 flex flex-wrap gap-2',
  secondaryCompact: `${ui.secondaryButton} ${ui.compact} rounded-lg!`,
  quietCompact: `${ui.quietButton} ${ui.compact} rounded-lg!`,
  stateAlert: 'mt-3.5',
  planAlert: 'mt-3 [&>*]:p-3',
  final: `mt-5 border-t pt-4 ${colors.border}`,
  finalTitle: `mb-1 text-sm font-semibold ${colors.ink}`,
  empty: `py-1 text-left ${colors.muted}`,
  emptyTitle: `mb-1 text-sm font-semibold ${colors.ink}`,
  emptyCopy: 'mb-0 max-w-[70ch] text-[13px] leading-relaxed',
  link: `inline-flex items-center gap-1.5 no-underline hover:underline [&_svg]:size-3.5 [&_svg]:shrink-0 ${colors.accentText}`,
  pre: `mt-2.5 mb-0 max-h-80 max-w-full overflow-auto rounded-lg p-3 text-xs leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] ${mono} ${colors.composer} ${colors.ink}`,
  plans: `mt-4 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-stretch border-t max-[760px]:grid-cols-[minmax(0,1fr)] ${colors.border}`,
  plan: `min-w-0 pt-4 first:pr-5 last:border-l last:pl-5 max-[760px]:first:pr-0 max-[760px]:last:mt-4 max-[760px]:last:border-t max-[760px]:last:border-l-0 max-[760px]:last:pl-0 ${colors.border}`,
  planTitle: `mb-1 text-sm font-semibold ${colors.ink}`,
  planNote: `mt-2 mb-0 text-[13px] ${colors.muted}`,
  planTimings: `mt-3 flex flex-wrap gap-x-3.5 gap-y-1 text-xs tabular-nums [&_span]:font-[inherit]! ${colors.muted}`,
  footer: `flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t pt-3 text-xs ${colors.border} ${colors.muted}`,
  footerNote: 'm-0 text-xs',
  grafanaNote: 'm-0 min-w-0 text-xs [overflow-wrap:anywhere]',
} as const;
