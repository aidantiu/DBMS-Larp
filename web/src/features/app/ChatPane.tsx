import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpIcon, BarChartIcon, PaperPlaneIcon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, scopeKey, type ApiResponse } from '../../lib/http';
import { MODE_LABELS, usesOffset, type Channel, type Message, type Server } from '../../lib/models';
import { ErrorState, LoadingRows, TimingBadge } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { chronologicalMessages, fetchMessagePage, nextHistoryParam, restoreLatestMessages, sendMessage, type HistoryParam } from './api';
import { isDefinitiveFailure } from './matchAttempts';

type ScrollIntent = 'bottom' | { height: number; top: number } | null;

function initials(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || '?';
}

function toneOf(id: string): number {
  let sum = 0;
  for (const char of id) sum += char.charCodeAt(0);
  return sum % 5;
}

function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function dayOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function MessageRow({ message, mine }: { message: Message; mine: boolean }) {
  const { author } = message;
  return <li className={`ws-message${mine ? ' mine' : ''}`}>
    <span className={`ws-avatar tone-${toneOf(author.id)}`} aria-hidden="true">{initials(author.name)}</span>
    <div className="ws-message-body">
      <div className="ws-message-head">
        <strong>{author.name}</strong>
        <span className="ws-rank-badge mono" title="Rank and MMR in this server at read time">#{author.rank} / {author.mmr} MMR</span>
        <time dateTime={message.created_at} title={new Date(message.created_at).toString()}>{clock(message.created_at)}</time>
      </div>
      <p>{message.content}</p>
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
      <textarea aria-label={`Message #${channel.name}`} placeholder={`Message #${channel.name}`} rows={2} value={text}
        onChange={event => setText(event.target.value)} onKeyDown={onKeyDown} readOnly={sending} aria-describedby="composer-hint" />
      <button type="submit" className="button" disabled={sending || text.trim() === ''}><PaperPlaneIcon />{sending ? 'Sending…' : 'Send'}</button>
    </div>
    <p id="composer-hint" className="ws-hint muted">Enter sends, Shift+Enter adds a line. The message appears after the server commits it.</p>
    {problem && <div className="ws-send-error" role="alert">
      <strong>{problem.maybeCommitted ? 'Send did not finish' : 'Message not sent'}</strong>
      <p>{problem.message} Your text is still in the box and was not retried.{problem.maybeCommitted ? ' It may have been committed. Check the latest messages before sending again.' : ''}</p>
      {problem.maybeCommitted && <button type="button" className="button secondary compact" onClick={onCheckLatest}><ReloadIcon />Check latest messages</button>}
    </div>}
    {sent && <p className="ws-sent" role="status">Committed message {sent.data.id}. <TimingBadge response={sent} /></p>}
  </form>;
}

export function ChatPane({ server, channel, leaderboardOpen, onToggleLeaderboard }: {
  server: Server; channel: Channel; leaderboardOpen: boolean; onToggleLeaderboard: () => void;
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
  return <main className="ws-chat" aria-labelledby="channel-title">
    <header className="ws-chat-head">
      <div className="ws-chat-title">
        <h1 id="channel-title"># {channel.name}</h1>
        <p className="muted">Server ranks are exact at read time · {server.name}</p>
      </div>
      <div className="ws-chat-tools">
        <TimingBadge response={lastRead} />
        <button type="button" className="button secondary" aria-expanded={leaderboardOpen} aria-controls="leaderboard-drawer" onClick={onToggleLeaderboard}>
          <BarChartIcon />Leaderboard
        </button>
      </div>
    </header>

    {history.isPending ? <div className="ws-feed"><LoadingRows label={`Loading #${channel.name}`} /></div>
      : history.data === undefined ? <div className="ws-feed ws-feed-state"><ErrorState error={history.error} title="Could not load messages" onRetry={() => void history.refetch()} /></div>
      : <div className="ws-feed" ref={listRef} tabIndex={0} role="region" aria-label={`Messages in #${channel.name}`}>
        <div className="ws-history-bar">
          {history.hasNextPage
            ? <button type="button" className="button quiet compact" onClick={() => void loadOlder()} disabled={history.isFetchingNextPage}>
              <ArrowUpIcon />{history.isFetchingNextPage ? 'Loading older messages…' : 'Load older messages'}
            </button>
            : <span className="muted ws-history-end">{messages.length > 0 ? 'Start of channel history' : ''}</span>}
          <span className="muted mono ws-history-mode">{usesOffset(scope.mode) ? 'OFFSET pages' : 'Keyset cursor'} · {MODE_LABELS[scope.mode].split(' · ')[0]}</span>
        </div>
        {history.isError && <ErrorState error={history.error}
          title={history.isFetchNextPageError ? 'Could not load older messages' : 'Could not refresh messages'}
          onRetry={() => void (history.isFetchNextPageError ? loadOlder() : history.refetch())} />}
        {messages.length === 0
          ? <div className="empty-state"><h2>No messages in #{channel.name} yet</h2><p>Send the first message below.</p></div>
          : <ol className="ws-messages" aria-label={`${messages.length} loaded messages, oldest first`}>
            {messages.map(message => {
              const day = dayOf(message.created_at);
              const divider = day !== days;
              days = day;
              return <Fragment key={message.id}>
                {divider && day && <li className="ws-day" aria-hidden="true"><span>{day}</span></li>}
                <MessageRow message={message} mine={message.author.id === user.id} />
              </Fragment>;
            })}
          </ol>}
      </div>}

    <Composer key={channel.id} channel={channel}
      onCommitted={() => { scroll.current = 'bottom'; }}
      onCheckLatest={() => { scroll.current = 'bottom'; void restoreLatestMessages(client, messagesKey); }} />
  </main>;
}
