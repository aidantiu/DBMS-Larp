import { createContext, Fragment, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpIcon, BarChartIcon, HamburgerMenuIcon, PaperPlaneIcon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, scopeKey, type ApiResponse } from '../../lib/http';
import type { Channel, Message } from '../../lib/models';
import { Avatar } from '../../components/Avatar';
import { colors, transition, ui } from '../../lib/styles';
import { ErrorState, LoadingRows, TimingBadge } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { chronologicalMessages, fetchMessagePage, LIVE_CHANNEL_MS, nextHistoryParam, restoreLatestMessages, sendMessage, type HistoryParam } from './api';
import { isDefinitiveFailure } from './matchAttempts';

type ScrollIntent = 'bottom' | { height: number; top: number } | null;

/** Messages from one author within this window share a single avatar and header. */
const GROUP_WINDOW_MS = 7 * 60 * 1000;
/** The live badge's message rate covers this window. */
const RATE_WINDOW_MS = 10_000;
/** Within this distance of the bottom the list follows new messages. */
const FOLLOW_PX = 120;
/** Rows kept while live; older ones scroll away like a busy Discord channel. */
const FEED_CAP = 150;
/** Messages that arrived while watching slide in; the first load does not animate. */
const arrival = `transition-[opacity,translate,background-color] duration-200 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:duration-0 no-motion:duration-0`;

/** The top border continues the desktop container edge started by the sidebar; it sits inside the box, so x and width are unchanged. */
export const chatMain = `flex min-h-0 min-w-0 flex-1 flex-col min-[821px]:border-t ${colors.surface} ${colors.border}`;
export const chatHead = `flex h-12 shrink-0 items-center gap-2 border-b px-4 max-[821px]:px-2 ${colors.border}`;
export const chatTitle = `m-0 min-w-0 flex-1 truncate text-[16px] leading-6 font-semibold tracking-[0] ${colors.ink}`;
export const thinScroll = '[scrollbar-width:thin] [scrollbar-color:#3f4148_transparent] light:[scrollbar-color:#e2e2e5_transparent] night:[scrollbar-color:#272d3d_transparent] onyx:[scrollbar-color:#1f1f25_transparent]';

const messageType = 'text-[16px] leading-[22px] chat-small:text-[14px] chat-small:leading-[19.25px] chat-large:text-[18px] chat-large:leading-[24.75px]';
const motionOff = 'motion-reduce:duration-0 no-motion:duration-0';
const lineBg = 'before:bg-[#3f4148] after:bg-[#3f4148] light:before:bg-[#e2e2e5] light:after:bg-[#e2e2e5] night:before:bg-[#272d3d] night:after:bg-[#272d3d] onyx:before:bg-[#1f1f25] onyx:after:bg-[#1f1f25]';
const sendColor = 'not-disabled:text-[#a4adff] light:not-disabled:text-[#4752c4] night:not-disabled:text-[#abb4ff] onyx:not-disabled:text-[#a9b1ff]';
const messageRow = `group grid grid-cols-[40px_minmax(0,1fr)] gap-x-4 px-4 py-0.5 max-[821px]:gap-x-3 max-[821px]:px-2 ${transition} ${colors.hoverSurface}`;
/** The document-level button radius outranks a plain utility, so the 8px scale needs the important flag. */
const toolButton = `${ui.iconButton} rounded-lg!`;
const compactSecondary = `${ui.secondaryButton} ${ui.compact} rounded-lg!`;

/** Mobile server/channel navigation lives in AppPanel; headers here only need to open it. */
export const NavigationContext = createContext<{ open: boolean; openNavigation: () => void } | null>(null);

export function NavigationButton() {
  const navigation = useContext(NavigationContext);
  if (!navigation) return null;
  return <button type="button" className={`${toolButton} min-[821px]:hidden`} aria-label="Open servers and channels" title="Open servers and channels"
    aria-expanded={navigation.open} aria-controls="ws-nav" onClick={navigation.openNavigation}><HamburgerMenuIcon /></button>;
}

function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function dayOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

const MessageRow = memo(function MessageRow({ message, mine, grouped, fresh }: { message: Message; mine: boolean; grouped: boolean; fresh: boolean }) {
  const { author } = message;
  const time = <time dateTime={message.created_at} title={new Date(message.created_at).toString()}>{clock(message.created_at)}</time>;
  const rowClass = fresh ? `${messageRow} ${arrival}` : messageRow;
  if (grouped) {
    return <li className={rowClass} data-message-id={message.id}>
      <span className={`block text-right text-[11px] leading-[22px] whitespace-nowrap opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100 ${motionOff} ${colors.muted}`}>{time}</span>
      <p className={`m-0 wrap-anywhere whitespace-pre-wrap ${messageType} ${colors.text}`} data-message-content>{message.content}</p>
    </li>;
  }
  return <li className={`${rowClass} mt-[17px]`} data-message-id={message.id}>
    <Avatar name={author.name} id={author.id} size="lg" className="mt-0.5" />
    <div>
      <div className={`flex min-h-[22px] flex-wrap items-baseline gap-x-2 text-[12px] leading-[22px] ${colors.muted}`} data-message-header>
        <strong className={`text-[16px] leading-[22px] font-medium wrap-anywhere ${colors.ink}`}>{author.name}</strong>
        <span className={mine ? `rounded-sm px-1.5 leading-4 ${colors.accentSoft} ${colors.accentText}` : 'leading-4'} title="Rank and MMR in this server at read time">#{author.rank} · {author.mmr} MMR</span>
        {time}
      </div>
      <p className={`m-0 wrap-anywhere whitespace-pre-wrap ${messageType} ${colors.text}`} data-message-content>{message.content}</p>
    </div>
  </li>;
});

function Composer({ channel, onCommitted, onCheckLatest }: { channel: Channel; onCommitted: () => void; onCheckLatest: () => void }) {
  const { scope } = useWorkspace();
  const client = useQueryClient();
  const alive = useRef(true);
  const busy = useRef(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<{ message: string; maybeCommitted: boolean } | null>(null);
  const [sent, setSent] = useState<ApiResponse<Message> | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  async function submit() {
    if (busy.current || text.trim() === '') return;
    busy.current = true;
    setSending(true);
    setProblem(null);
    setSent(null);
    // A late answer must not touch a newer identity or mode: capture it now, apply only if still mounted.
    const requestScope = scope;
    try {
      const response = await sendMessage(requestScope, channel.id, text);
      if (alive.current) { onCommitted(); setText(''); setSent(response); }
      void restoreLatestMessages(client, scopeKey(requestScope, 'messages', channel.id));
    } catch (error) {
      if (alive.current) setProblem({ message: errorMessage(error), maybeCommitted: !isDefinitiveFailure(error) });
    } finally {
      busy.current = false;
      if (alive.current) setSending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return <form className={`shrink-0 px-4 pb-2 max-[821px]:px-2 ${colors.surface}`} onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className={`flex min-h-12 items-end gap-1 rounded-lg border pr-2 pl-4 transition-[border-color] duration-200 focus-within:border-[#5865f2]! ${motionOff} ${colors.border} ${colors.composer}`}>
      <textarea className={`field-sizing-content max-h-[40dvh] min-h-[46px] min-w-0 flex-1 resize-none border-0 bg-transparent px-0 py-3 outline-0 focus-visible:outline-0! ${messageType} ${colors.text}`} aria-label={`Message #${channel.name}`} placeholder={`Message #${channel.name}`} rows={1} value={text}
        onChange={event => setText(event.target.value)} onKeyDown={onKeyDown} readOnly={sending} aria-describedby="composer-hint" />
      <button type="submit" className={`${toolButton} my-[7px] ${sendColor}`} aria-label="Send" title="Send" disabled={sending || text.trim() === ''}><PaperPlaneIcon /></button>
    </div>
    <p id="composer-hint" className="sr-only">Enter sends. Shift+Enter adds a line. The message appears after the server commits it.</p>
    {problem && <div className={`mt-2 rounded-lg border border-[#ff8993] light:border-[#b42336] px-3 py-2.5 text-[13px] ${colors.dangerSoft} ${colors.ink}`} role="alert">
      <strong className={colors.danger}>{problem.maybeCommitted ? 'Send did not finish' : 'Message not sent'}</strong>
      <p className="mt-1 mb-2 leading-[1.45] wrap-anywhere last:mb-0">{problem.message} Your text is still in the box and was not retried.{problem.maybeCommitted ? ' It may have been committed. Check the latest messages before sending again.' : ''}</p>
      {problem.maybeCommitted && <button type="button" className={compactSecondary} onClick={onCheckLatest}><ReloadIcon />Check latest messages</button>}
    </div>}
    {sent && <p className="sr-only" role="status">Committed message {sent.data.id}. <TimingBadge response={sent} /></p>}
  </form>;
}

/**
 * The live channel as a steady stream: each read's new messages are queued and played out evenly over the next
 * poll window (several per frame when busy) instead of landing as one block. Keeps the last FEED_CAP rows.
 */
function useLiveFeed(messages: readonly Message[]) {
  const initial = useRef<ReadonlySet<string> | null>(null);
  const seen = useRef(new Set<string>());
  const queue = useRef<Message[]>([]);
  const perMs = useRef(0);
  const frame = useRef<number | null>(null);
  const arrivals = useRef<{ at: number; count: number }[]>([]);
  const [feed, setFeed] = useState<readonly Message[]>([]);
  const [rate, setRate] = useState(0);

  useEffect(() => {
    if (messages.length === 0) return;
    if (initial.current === null) {
      initial.current = new Set(messages.map(message => message.id));
      for (const message of messages) seen.current.add(message.id);
      setFeed(messages.slice(-FEED_CAP));
      return;
    }
    const added = messages.filter(message => !seen.current.has(message.id));
    if (added.length === 0) return;
    for (const message of added) seen.current.add(message.id);
    // Only IDs still inside the API's newest page can come back; forget the rest.
    if (seen.current.size > 4 * FEED_CAP) seen.current = new Set(messages.map(message => message.id));
    arrivals.current.push({ at: Date.now(), count: added.length });
    queue.current.push(...added);
    perMs.current = queue.current.length / LIVE_CHANNEL_MS;
    if (frame.current !== null) return;
    let last = performance.now();
    let credit = 0;
    const play = (now: number) => {
      credit += (now - last) * perMs.current;
      last = now;
      const count = Math.min(queue.current.length, Math.floor(credit));
      if (count > 0) {
        credit -= count;
        const batch = queue.current.splice(0, count);
        setFeed(current => [...current, ...batch].slice(-FEED_CAP));
      }
      frame.current = queue.current.length > 0 ? requestAnimationFrame(play) : null;
    };
    frame.current = requestAnimationFrame(play);
  }, [messages]);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);
  // Recomputed on a timer too, so the rate falls back to 0 when messages stop.
  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      arrivals.current = arrivals.current.filter(entry => now - entry.at < RATE_WINDOW_MS);
      setRate(arrivals.current.reduce((sum, entry) => sum + entry.count, 0) / (RATE_WINDOW_MS / 1000));
    };
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);
  return { feed, rate, isFresh: (id: string) => initial.current !== null && !initial.current.has(id) };
}

export function ChatPane({ channel, leaderboardOpen, onToggleLeaderboard }: {
  channel: Channel; leaderboardOpen: boolean; onToggleLeaderboard: () => void;
}) {
  const { scope, user } = useWorkspace();
  const client = useQueryClient();
  const listRef = useRef<HTMLDivElement>(null);
  const scroll = useRef<ScrollIntent>('bottom');
  const following = useRef(true);
  const [live, setLive] = useState(true);
  const messagesKey = scopeKey(scope, 'messages', channel.id);
  const history = useInfiniteQuery({
    queryKey: messagesKey,
    queryFn: ({ pageParam, signal }) => fetchMessagePage(scope, channel.id, pageParam, signal),
    initialPageParam: { kind: 'latest' } as HistoryParam,
    getNextPageParam: last => nextHistoryParam(last.data, scope.mode),
    retry: false,
    refetchOnWindowFocus: false,
    // Live re-reads only the newest page; once older history is loaded it pauses rather than re-read every page.
    refetchInterval: query => live && (query.state.data?.pages.length ?? 0) <= 1 ? LIVE_CHANNEL_MS : false,
  });
  const messages = useMemo(() => chronologicalMessages((history.data?.pages ?? []).map(page => page.data)), [history.data]);
  const lastRead = history.data?.pages.at(-1);
  const { feed, rate, isFresh } = useLiveFeed(messages);
  const paused = (history.data?.pages.length ?? 0) > 1;
  // Reading older history shows the pages as loaded; otherwise the paced live stream.
  const shown = paused || feed.length === 0 ? messages : feed;

  useLayoutEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const intent = scroll.current;
    if (intent === null) {
      // New live messages keep the view at the bottom unless the reader scrolled up.
      if (following.current && shown.length > 0) element.scrollTop = element.scrollHeight;
      return;
    }
    // Wait for an explicit fetch (older page or post-write refetch) to land before moving the view.
    if (history.isFetching) return;
    if (intent === 'bottom') {
      if (shown.length === 0) return;
      element.scrollTop = element.scrollHeight;
    } else {
      element.scrollTop = intent.top + (element.scrollHeight - intent.height);
    }
    scroll.current = null;
  }, [shown, history.isFetching]);

  async function loadOlder() {
    const element = listRef.current;
    if (element) scroll.current = { height: element.scrollHeight, top: element.scrollTop };
    const outcome = await history.fetchNextPage();
    if (outcome.isError) scroll.current = null;
  }

  let days = '';
  let previous: Message | undefined;
  return <main className={chatMain} aria-labelledby="channel-title">
    <header className={chatHead}>
      <NavigationButton />
      <h1 id="channel-title" className={chatTitle}><span className={`mr-1 text-[20px] leading-6 font-normal ${colors.muted}`}>#</span> {channel.name}</h1>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={() => setLive(value => !value)} aria-pressed={live}
          title={live ? (paused ? 'Live paused while older history is loaded' : 'Showing new messages as they arrive. Click to pause.') : 'Click to show new messages as they arrive'}
          className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[11px] leading-4 font-semibold tabular-nums ${colors.border} ${live && !paused ? colors.success : colors.muted} ${colors.hoverSurface}`}>
          <span aria-hidden="true" className={`size-2 rounded-full ${live && !paused ? 'bg-current' : 'bg-current opacity-50'}`} />
          <span className="max-[821px]:sr-only">{live ? (paused ? 'LIVE paused' : `LIVE · ${rate.toFixed(1)} msg/s`) : 'Paused'}</span>
        </button>
        <TimingBadge response={lastRead} />
        <button type="button" className={toolButton} aria-label="Leaderboard" title="Leaderboard" aria-expanded={leaderboardOpen} aria-controls="leaderboard-drawer" onClick={onToggleLeaderboard}>
          <BarChartIcon />
        </button>
      </div>
    </header>

    {history.isPending ? <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 ${thinScroll}`}><LoadingRows label={`Loading #${channel.name}`} /></div>
      : history.data === undefined ? <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 ${thinScroll}`}><ErrorState error={history.error} title="Could not load messages" onRetry={() => void history.refetch()} /></div>
      : <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 ${thinScroll}`} ref={listRef} tabIndex={0} role="region" aria-label={`Messages in #${channel.name}`}
        onScroll={event => { const el = event.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX; }}>
        <div className="flex min-h-12 items-center justify-center px-4 py-2 max-[821px]:px-2">
          {history.hasNextPage
            ? <button type="button" className={compactSecondary} onClick={() => void loadOlder()} disabled={history.isFetchingNextPage}>
              <ArrowUpIcon />{history.isFetchingNextPage ? 'Loading older messages…' : 'Load older messages'}
            </button>
            : messages.length > 0 && <span className={`text-xs ${colors.muted}`}>Start of #{channel.name} history</span>}
        </div>
        {history.isError && <ErrorState error={history.error}
          title={history.isFetchNextPageError ? 'Could not load older messages' : 'Could not refresh messages'}
          onRetry={() => void (history.isFetchNextPageError ? loadOlder() : history.refetch())} />}
        {shown.length === 0
          ? <div className={`px-4 py-12 ${colors.muted}`}><h2 className={`m-0 text-xl leading-7 font-semibold tracking-[0] ${colors.ink}`}>No messages in #{channel.name} yet</h2><p className="mt-1 mb-0">Send the first message below.</p></div>
          : <ol className="m-0 list-none p-0" aria-label={`${shown.length} loaded messages, oldest first`}>
            {shown.map(message => {
              const day = dayOf(message.created_at);
              const divider = day !== days;
              days = day;
              const gap = previous ? new Date(message.created_at).getTime() - new Date(previous.created_at).getTime() : Number.NaN;
              const grouped = !divider && previous?.author.id === message.author.id && gap >= 0 && gap < GROUP_WINDOW_MS;
              previous = message;
              return <Fragment key={message.id}>
                {divider && day && <li className={`mx-4 mt-6 mb-2 flex items-center gap-2 text-xs leading-4 font-semibold before:h-px before:flex-1 before:content-[''] after:h-px after:flex-1 after:content-[''] max-[821px]:mx-2 ${lineBg} ${colors.muted}`} aria-hidden="true"><span>{day}</span></li>}
                <MessageRow message={message} mine={message.author.id === user.id} grouped={grouped} fresh={!paused && isFresh(message.id)} />
              </Fragment>;
            })}
          </ol>}
      </div>}

    <Composer key={channel.id} channel={channel}
      onCommitted={() => { scroll.current = 'bottom'; }}
      onCheckLatest={() => { scroll.current = 'bottom'; void restoreLatestMessages(client, messagesKey); }} />
  </main>;
}
