import { colors, mono, ui } from '../../lib/styles';

/** Literal Tailwind utilities shared by the admin tools. */

const warningBorder = 'border-[#e8bc70] light:border-[#845b12]';
const inkOnHover = 'enabled:hover:text-[#f2f3f5] light:enabled:hover:text-[#202127] night:enabled:hover:text-[#eff1fa] onyx:enabled:hover:text-[#f4f4f7]';
const badgeBase = 'inline-block rounded-full px-2.5 py-1 text-xs leading-[1.4] font-medium whitespace-nowrap normal-case';

export type BadgeTone = 'synthetic' | 'passed' | 'failed' | 'error' | 'running';

const badgeTones: Record<BadgeTone, string> = {
  synthetic: `${colors.accentSoft} ${colors.accentText}`,
  passed: `${colors.successSoft} ${colors.success}`,
  failed: `${colors.dangerSoft} ${colors.danger}`,
  error: `${colors.dangerSoft} ${colors.danger}`,
  running: `${colors.warningSoft} ${colors.warning}`,
};

export function badge(tone: BadgeTone): string {
  return `${badgeBase} ${badgeTones[tone]}`;
}

export const admin = {
  page: 'mx-auto grid max-w-[1360px] gap-8 px-12 pt-8 pb-14 max-[1100px]:px-6 max-[760px]:gap-6 max-[760px]:px-4 max-[760px]:pt-5 max-[760px]:pb-10',
  header: 'flex items-start justify-between gap-4',
  headerMain: 'flex items-start gap-3.5',
  pageTitle: `mb-1.5 text-[clamp(26px,3.2vw,34px)] ${colors.ink}`,
  pageSubtitle: `m-0 text-[15px] ${colors.muted}`,
  panel: `${ui.panel} p-6 max-[760px]:px-4 max-[760px]:py-[18px]`,
  inspector: 'grid gap-3.5',
  panelHead: 'flex items-start justify-between gap-4 max-[760px]:flex-col',
  panelHeadRoomy: 'mb-5',
  panelHeadTight: 'mb-1',
  panelTitle: `mb-1 ${colors.ink}`,
  panelCopy: `m-0 max-w-[78ch] text-[13px] ${colors.muted}`,
  runForm: 'grid grid-cols-[minmax(150px,1fr)_minmax(220px,2fr)_minmax(110px,.8fr)_minmax(170px,1.2fr)_auto] items-end gap-4 max-[1100px]:grid-cols-2 max-[760px]:grid-cols-[minmax(0,1fr)]',
  explainForm: 'grid grid-cols-[minmax(180px,1fr)_minmax(240px,2fr)_minmax(180px,1fr)_minmax(180px,1fr)_auto] items-end gap-4 max-[1100px]:grid-cols-2 max-[760px]:grid-cols-[minmax(0,1fr)]',
  formButton: `${ui.button} max-[1100px]:col-span-full max-[1100px]:justify-self-start`,
  readonlyValue: `flex min-h-[41px] items-center rounded-md border border-dashed px-3 text-sm font-normal ${colors.border} ${colors.ink}`,
  input: `${ui.control} ${mono}`,
  select: ui.control,
  fieldError: ui.fieldError,
  hint: 'mt-2 mb-0 text-xs leading-normal',
  hintStale: `mt-2 mb-0 text-xs leading-normal font-medium ${colors.warning}`,
  hintMuted: `mt-2 mb-0 text-xs leading-normal ${colors.muted}`,
  hintMono: `mt-2 mb-0 text-xs leading-normal ${colors.muted} ${mono}`,
  alert: `mt-3.5 rounded-md border px-4 py-3.5 ${warningBorder} ${colors.warningSoft} ${colors.warning}`,
  alertCopy: 'mt-1.5 mb-2.5 text-[13px] [overflow-wrap:anywhere]',
  alertButton: `${ui.secondaryButton} mt-0.5`,
  lookup: 'mt-[18px] flex max-w-[520px] items-end gap-3 max-[760px]:max-w-none max-[760px]:flex-col max-[760px]:items-stretch',
  lookupField: `${ui.field} flex-1`,
  runState: `mt-[22px] border-t pt-5 ${colors.border}`,
  runLine: `flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] ${colors.muted}`,
  runId: `${mono} text-xs ${colors.ink}`,
  status: `mt-2.5 mb-3.5 text-sm ${colors.ink}`,
  metrics: 'm-0 grid grid-cols-3 gap-6 max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-3.5',
  metricLabel: `text-xs font-medium tracking-[.04em] uppercase ${colors.muted}`,
  metricValue: `${mono} mt-1 mr-0 mb-0 ml-0 text-[clamp(26px,3.4vw,40px)] leading-[1.15] [font-variant-numeric:tabular-nums] [overflow-wrap:anywhere] ${colors.ink}`,
  metricWaiting: `${mono} mt-1 mr-0 mb-0 ml-0 text-[clamp(18px,2.2vw,24px)] leading-[2.1] [font-variant-numeric:tabular-nums] [overflow-wrap:anywhere] ${colors.muted}`,
  actions: 'mt-4 flex flex-wrap gap-2',
  secondaryCompact: `${ui.secondaryButton} ${ui.compact}`,
  quietCompact: `${ui.quietButton} ${inkOnHover} ${ui.compact}`,
  stateAlert: 'mt-3.5',
  planAlert: 'mt-3 [&>*]:p-3',
  final: `mt-5 border-t pt-4 ${colors.border}`,
  finalTitle: `mb-1 ${colors.ink}`,
  empty: `px-4 pt-7 pb-2 text-center ${colors.muted}`,
  emptyTitle: colors.ink,
  emptyCopy: 'mx-auto max-w-[54ch]',
  link: `${colors.accentText} no-underline hover:underline`,
  pre: `mt-2.5 mb-0 max-h-80 overflow-auto rounded-md border p-3 text-xs leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] ${mono} ${colors.composer} ${colors.border} ${colors.ink}`,
  plans: 'grid grid-cols-2 items-start gap-6 max-[760px]:grid-cols-[minmax(0,1fr)]',
  plan: `min-w-0 rounded-md border p-5 ${colors.surface} ${colors.border}`,
  planTitle: `mb-1 ${colors.ink}`,
  planNote: `mt-3 mb-0 text-[13px] ${colors.muted}`,
  planTimings: `mt-3 flex flex-wrap gap-x-3.5 gap-y-1 text-xs ${colors.muted}`,
  footer: 'flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-[13px]',
  footerNote: `m-0 text-xs ${colors.muted}`,
  grafanaNote: `m-0 max-w-[70ch] text-xs ${colors.muted}`,
} as const;
