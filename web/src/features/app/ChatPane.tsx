import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpIcon, BarChartIcon, HamburgerMenuIcon, PaperPlaneIcon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, scopeKey, type ApiResponse } from '../../lib/http';
import type { Channel, Message } from '../../lib/models';
import { Avatar } from '../../components/Avatar';
import { ErrorState, LoadingRows, TimingBadge } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { chronologicalMessages, fetchMessagePage, nextHistoryParam, restoreLatestMessages, sendMessage, type HistoryParam } from './api';
import { isDefinitiveFailure } from './matchAttempts';

type ScrollIntent = 'bottom' | { height: number; top: number } | null;

/** Messages from one author within this window share a single avatar and header. */
const GROUP_WINDOW_MS = 7 * 60 * 1000;

/** Mobile server/channel navigation lives in AppPanel; headers here only need to open it. */
export const NavigationContext = createContext<{ open: boolean; openNavigation: () => void } | null>(null);

export function NavigationButton() {
  const navigation = useContext(NavigationContext);
  if (!navigation) return null;
  return <button type="button" className="icon-button ws-nav-toggle" aria-label="Open servers and channels" title="Open servers and channels"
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

function MessageRow({ message, mine, grouped }: { message: Message; mine: boolean; grouped: boolean }) {
  const { author } = message;
  const time = <time dateTime={message.created_at} title={new Date(message.created_at).toString()}>{clock(message.created_at)}</time>;
  if (grouped) {
    return <li className={`ws-message grouped${mine ? ' mine' : ''}`} data-message-id={message.id}>
      <span className="ws-message-gutter">{time}</span>
      <p className="ws-message-text">{message.content}</p>
    </li>;
  }
  return <li className={`ws-message start${mine ? ' mine' : ''}`} data-message-id={message.id}>
    <Avatar name={author.name} id={author.id} className="ws-message-avatar" />
    <div className="ws-message-body">
      <div className="ws-message-head">
        <strong>{author.name}</strong>
        <span className="ws-rank-badge" title="Rank and MMR in this server at read time">#{author.rank} · {author.mmr} MMR</span>
        {time}
      </div>
      <p className="ws-message-text">{message.content}</p>
    </div>
  </li>;
}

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

  return <form className="ws-composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className="ws-composer-box">
      <textarea aria-label={`Message #${channel.name}`} placeholder={`Message #${channel.name}`} rows={1} value={text}
        onChange={event => setText(event.target.value)} onKeyDown={onKeyDown} readOnly={sending} aria-describedby="composer-hint" />
      <button type="submit" className="icon-button ws-send" aria-label="Send" title="Send" disabled={sending || text.trim() === ''}><PaperPlaneIcon /></button>
    </div>
    <p id="composer-hint" className="sr-only">Enter sends. Shift+Enter adds a line. The message appears after the server commits it.</p>
    {problem && <div className="ws-send-error" role="alert">
      <strong>{problem.maybeCommitted ? 'Send did not finish' : 'Message not sent'}</strong>
      <p>{problem.message} Your text is still in the box and was not retried.{problem.maybeCommitted ? ' It may have been committed. Check the latest messages before sending again.' : ''}</p>
      {problem.maybeCommitted && <button type="button" className="button secondary compact" onClick={onCheckLatest}><ReloadIcon />Check latest messages</button>}
    </div>}
    {sent && <p className="sr-only" role="status">Committed message {sent.data.id}. <TimingBadge response={sent} /></p>}
  </form>;
}

export function ChatPane({ channel, leaderboardOpen, onToggleLeaderboard }: {
  channel: Channel; leaderboardOpen: boolean; onToggleLeaderboard: () => void;
}) {
  const { scope, user } = useWorkspace();
  const client = useQueryClient();
  const listRef = useRef<HTMLDivElement>(null);
  const scroll = useRef<ScrollIntent>('bottom');
  const messagesKey = scopeKey(scope, 'messages', channel.id);
  const history = useInfiniteQuery({
    queryKey: messagesKey,
    queryFn: ({ pageParam, signal }) => fetchMessagePage(scope, channel.id, pageParam, signal),
    initialPageParam: { kind: 'latest' } as HistoryParam,
    getNextPageParam: last => nextHistoryParam(last.data, scope.mode),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const messages = useMemo(() => chronologicalMessages((history.data?.pages ?? []).map(page => page.data)), [history.data]);
  const lastRead = history.data?.pages.at(-1);

  useLayoutEffect(() => {
    const element = listRef.current;
    const intent = scroll.current;
    // Wait for any fetch (older page or post-write refetch) to land before moving the view.
    if (!element || !intent || history.isFetching) return;
    if (intent === 'bottom') {
      if (messages.length === 0) return;
      element.scrollTop = element.scrollHeight;
    } else {
      element.scrollTop = intent.top + (element.scrollHeight - intent.height);
    }
    scroll.current = null;
  }, [messages, history.isFetching]);

  async function loadOlder() {
    const element = listRef.current;
    if (element) scroll.current = { height: element.scrollHeight, top: element.scrollTop };
    const outcome = await history.fetchNextPage();
    if (outcome.isError) scroll.current = null;
  }

  let days = '';
  let previous: Message | undefined;
  return <main className="ws-chat" aria-labelledby="channel-title">
    <header className="ws-chat-head">
      <NavigationButton />
      <h1 id="channel-title" className="ws-chat-title"># {channel.name}</h1>
      <div className="ws-chat-tools">
        <TimingBadge response={lastRead} />
        <button type="button" className="icon-button" aria-label="Leaderboard" title="Leaderboard" aria-expanded={leaderboardOpen} aria-controls="leaderboard-drawer" onClick={onToggleLeaderboard}>
          <BarChartIcon />
        </button>
      </div>
    </header>

    {history.isPending ? <div className="ws-feed"><LoadingRows label={`Loading #${channel.name}`} /></div>
      : history.data === undefined ? <div className="ws-feed ws-feed-state"><ErrorState error={history.error} title="Could not load messages" onRetry={() => void history.refetch()} /></div>
      : <div className="ws-feed" ref={listRef} tabIndex={0} role="region" aria-label={`Messages in #${channel.name}`}>
        <div className="ws-history-bar">
          {history.hasNextPage
            ? <button type="button" className="button secondary compact" onClick={() => void loadOlder()} disabled={history.isFetchingNextPage}>
              <ArrowUpIcon />{history.isFetchingNextPage ? 'Loading older messages…' : 'Load older messages'}
            </button>
            : messages.length > 0 && <span className="ws-history-end">Start of #{channel.name} history</span>}
        </div>
        {history.isError && <ErrorState error={history.error}
          title={history.isFetchNextPageError ? 'Could not load older messages' : 'Could not refresh messages'}
          onRetry={() => void (history.isFetchNextPageError ? loadOlder() : history.refetch())} />}
        {messages.length === 0
          ? <div className="ws-empty"><h2>No messages in #{channel.name} yet</h2><p>Send the first message below.</p></div>
          : <ol className="ws-messages" aria-label={`${messages.length} loaded messages, oldest first`}>
            {messages.map(message => {
              const day = dayOf(message.created_at);
              const divider = day !== days;
              days = day;
              const gap = previous ? new Date(message.created_at).getTime() - new Date(previous.created_at).getTime() : Number.NaN;
              const grouped = !divider && previous?.author.id === message.author.id && gap >= 0 && gap < GROUP_WINDOW_MS;
              previous = message;
              return <Fragment key={message.id}>
                {divider && day && <li className="ws-day" aria-hidden="true"><span>{day}</span></li>}
                <MessageRow message={message} mine={message.author.id === user.id} grouped={grouped} />
              </Fragment>;
            })}
          </ol>}
      </div>}

    <Composer key={channel.id} channel={channel}
      onCommitted={() => { scroll.current = 'bottom'; }}
      onCheckLatest={() => { scroll.current = 'bottom'; void restoreLatestMessages(client, messagesKey); }} />
  </main>;
}
