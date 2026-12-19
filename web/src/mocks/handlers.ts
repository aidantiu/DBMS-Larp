import { http, HttpResponse } from 'msw';
import queryManifest from '../../../db/queries/manifest.json';
import { parseDurationMs } from '../lib/validation';
import { isId, MODE_LABELS, usesOffset, type Channel, type MatchRequest, type MatchResult, type Message, type MessagePage, type Mode, type OperatorSession, type RankedPlayer, type RunEvent, type RunRecord, type RunRequest, type User } from '../lib/models';

// Called only when the explicitly selected development mock mode starts.
// These are synthetic UI fixtures, not a seed pipeline, Elo implementation or benchmark evidence.
export function createDraftHandlers() {
  const csrf = 'draft'.padEnd(43, 'x');
  const modes = Object.keys(MODE_LABELS) as Mode[];
  const users: User[] = ['Faker', 'Zeus', 'Oner', 'Gumayusi', 'Keria', 'Chovy', 'Canyon', 'Peyz', 'Kiin', 'Lehends', 'Scout'].map((name, index) => ({
    id: (1789000000000000011n + BigInt(index < 5 ? index : index + 5)).toString(), name,
  }));
  const servers = [{ id: '1789000000000000001', name: 'LCK community' }, { id: '1789000000000000002', name: 'LEC community' }];
  const channels: Channel[] = [
    { id: '1789000000000000030', server_id: servers[0].id, name: 'general', category: 'Community' },
    { id: '1789000000000000031', server_id: servers[0].id, name: 'match-results', category: 'Community' },
    { id: '1789000000000000040', server_id: servers[1].id, name: 'general', category: 'Community' },
    { id: '1789000000000000041', server_id: servers[1].id, name: 'match-results', category: 'Community' },
  ];
  const ratings = new Map(servers.map(server => [server.id, new Map(users.map((user, index) => [user.id, [1873, 2038, 1790, 1830, 1748, 2098, 2010, 1902, 1965, 1801, 1818][index]]))]));
  type StoredMessage = Omit<Message, 'author'> & { authorId: string };
  const messages = new Map<string, StoredMessage[]>();
  const sentences = ['Anyone up for one more?', 'That last teamfight was so close.', 'I can play support this round.', 'Give me a minute, grabbing water.', 'Let’s queue when everyone is ready.', 'Good game. That comeback was worth it.', 'We need one more for a full team.', 'I’ll cover mid if someone takes jungle.', 'Same teams or are we switching it up?', 'Save the replay, that was clean.', 'Ready when you are.', 'Nice calls in that last game.'];
  for (const channel of channels) {
    const authors = users.filter(user => member(user.id, channel.server_id));
    messages.set(channel.id, Array.from({ length: channel.name === 'general' ? 64 : 4 }, (_, index) => ({
      id: (1789234567890123000n + BigInt(index) + BigInt(channels.indexOf(channel) * 100)).toString(),
      channel_id: channel.id,
      content: channel.name === 'general' ? sentences[index % sentences.length] : `Team ${index % 2 + 1} won game ${index + 1}. Good game, everyone.`,
      created_at: new Date(Date.UTC(2026, 11, 13, 15, index)).toISOString(),
      authorId: authors[index % authors.length].id,
    })).reverse());
  }
  let nextMessageId = 1789234567890129000n;
  let nextMatchId = 1789234567890139000n;
  const matched = new Map<string, { request: string; result: MatchResult }>();
  const runs = new Map<string, { record: RunRecord; events: RunEvent[]; subscribers: Set<ReadableStreamDefaultController<Uint8Array>>; timer?: ReturnType<typeof setInterval> }>();
  let activeRun: string | null = null;
  let runCounter = 0;
  const encoder = new TextEncoder();
  const error = (status: number, message: string) => HttpResponse.json({ error: message }, { status });
  function context(request: Request) {
    if (request.headers.get('X-Operator-CSRF') !== csrf) return error(403, 'Draft operator token missing. Refresh the operator session.');
    const user = users.find(value => value.id === request.headers.get('X-User-Id'));
    if (!user) return error(401, 'This synthetic user does not exist. Use a labelled draft fixture or enter its exact string ID.');
    const mode = (request.headers.get('X-DB-Mode') ?? '2') as Mode;
    if (!modes.includes(mode)) return error(400, 'Unknown or unavailable mode; A9 is skipped.');
    return { user, mode };
  }
  function member(userId: string, serverId: string) { return servers.some(server => server.id === serverId) && (userId !== users[5].id || serverId === servers[1].id); }
  function ranked(serverId: string): RankedPlayer[] {
    const values = ratings.get(serverId)!;
    return users.filter(user => member(user.id, serverId)).map(user => ({ ...user, mmr: values.get(user.id)!, rank: 0 })).sort((a, b) => b.mmr - a.mmr || (BigInt(a.id) > BigInt(b.id) ? -1 : 1)).map((user, index) => ({ ...user, rank: index + 1 }));
  }
  function message(stored: StoredMessage, serverId: string): Message {
    const { authorId, ...fields } = stored;
    return { ...fields, author: ranked(serverId).find(user => user.id === authorId)! };
  }
  function appJson(data: Parameters<typeof HttpResponse.json>[0], mode: Mode, status = 200) {
    const slow = mode === '1' || mode === 'A0';
    return HttpResponse.json(data, { status, headers: { 'Server-Timing': `db;dur=${slow ? '121.3' : '12.3'}, redis;dur=0, queue;dur=1.2, total;dur=${slow ? '124.8' : '14.8'}`, 'X-Query-Time-Ms': slow ? '121.3' : '12.3' } });
  }
  function sessionOnly(request: Request) { return request.headers.get('X-Operator-CSRF') === csrf; }
  const handlers = [
    http.get('/session', () => HttpResponse.json({ csrf_token: csrf, expires_at: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(), configured_api_modes: modes } satisfies OperatorSession)),
    http.delete('/session', () => new HttpResponse(null, { status: 204 })),
    http.get('/api/me', ({ request }) => { const ctx = context(request); return ctx instanceof Response ? ctx : appJson(ctx.user, ctx.mode); }),
    http.get('/api/me/servers', ({ request }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const url = new URL(request.url); const after = url.searchParams.get('after');
      if (after && !isId(after)) return error(400, 'Invalid server cursor.');
      const limit = Number(url.searchParams.get('limit') ?? '50');
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) return error(400, 'Server page limit must be 1 to 50.');
      const available = servers.filter(server => member(ctx.user.id, server.id) && (!after || BigInt(server.id) > BigInt(after)));
      const page = available.slice(0, limit);
      return appJson({ servers: page, next_after: available.length > limit ? page[page.length - 1].id : null }, ctx.mode);
    }),
    http.get('/api/servers/:serverId/channels', ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const serverId = String(params.serverId);
      if (!member(ctx.user.id, serverId)) return error(404, 'This demo user has no membership in that server.');
      return appJson({ channels: channels.filter(channel => channel.server_id === serverId) }, ctx.mode);
    }),
    http.get('/api/channels/:channelId/messages', ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const channel = channels.find(value => value.id === params.channelId);
      if (!channel || !member(ctx.user.id, channel.server_id)) return error(404, 'Channel not found for this demo user.');
      const url = new URL(request.url); const before = url.searchParams.get('before'); const pageNumber = url.searchParams.get('page');
      const offset = usesOffset(ctx.mode);
      if ((before && pageNumber) || (offset && before) || (!offset && pageNumber)) return error(400, 'Pagination form does not match the selected ablation step.');
      if (before && !isId(before)) return error(400, 'Invalid message cursor.');
      const limit = Number(url.searchParams.get('limit') ?? '50'); const page = Number(pageNumber ?? '1');
      if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(page) || page < 1) return error(400, 'Invalid page or limit.');
      const available = messages.get(channel.id)!.filter(value => !before || BigInt(value.id) < BigInt(before));
      const start = offset ? (page - 1) * limit : 0;
      const selected = available.slice(start, start + limit);
      const hasMore = available.length > start + limit;
      return appJson({ messages: selected.map(value => message(value, channel.server_id)), has_more: hasMore, next_before: !offset && hasMore ? selected[selected.length - 1].id : null, next_page: offset && hasMore ? page + 1 : null } satisfies MessagePage, ctx.mode);
    }),
    http.get('/api/channels/:channelId/messages/oldest', ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const channel = channels.find(value => value.id === params.channelId);
      if (!channel || !member(ctx.user.id, channel.server_id)) return error(404, 'Channel not found.');
      return appJson({ messages: messages.get(channel.id)!.slice(-50).map(value => message(value, channel.server_id)), has_more: false, next_before: null, next_page: null } satisfies MessagePage, ctx.mode);
    }),
    http.post('/api/channels/:channelId/messages', async ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const channel = channels.find(value => value.id === params.channelId);
      if (!channel || !member(ctx.user.id, channel.server_id)) return error(404, 'Channel not found.');
      const body = await request.json() as { content?: string };
      if (!body.content?.trim()) return error(400, 'A message must contain text.');
      const stored = { id: (++nextMessageId).toString(), channel_id: channel.id, content: body.content.trim(), created_at: new Date().toISOString(), authorId: ctx.user.id };
      messages.get(channel.id)!.unshift(stored);
      return appJson(message(stored, channel.server_id), ctx.mode, 201);
    }),
    http.get('/api/servers/:serverId/leaderboard', ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const serverId = String(params.serverId);
      if (!member(ctx.user.id, serverId)) return error(404, 'Server membership not found.');
      const limit = Number(new URL(request.url).searchParams.get('limit') ?? '100');
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) return error(400, 'Leaderboard limit must be 1 to 100.');
      return appJson({ players: ranked(serverId).slice(0, limit) }, ctx.mode);
    }),
    http.get('/api/servers/:serverId/players/:userId/rank', ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const serverId = String(params.serverId);
      if (!member(ctx.user.id, serverId)) return error(404, 'Server membership not found.');
      const player = ranked(serverId).find(value => value.id === params.userId);
      return player ? appJson(player, ctx.mode) : error(404, 'Player membership not found.');
    }),
    http.get('/api/servers/:serverId/search', ({ request, params }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const serverId = String(params.serverId); const query = new URL(request.url).searchParams.get('q')?.trim();
      if (!member(ctx.user.id, serverId)) return error(404, 'Server membership not found.');
      if (!query) return error(400, 'Enter search text.');
      const found = channels.filter(channel => channel.server_id === serverId).flatMap(channel => messages.get(channel.id)!.filter(value => value.content.toLowerCase().includes(query.toLowerCase())).map(value => message(value, serverId))).slice(0, 25);
      return appJson({ messages: found }, ctx.mode);
    }),
    http.post('/api/matches', async ({ request }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const key = request.headers.get('Idempotency-Key');
      if (!key) return error(400, 'Idempotency-Key is required.');
      const body = await request.json() as MatchRequest;
      const serial = JSON.stringify(body);
      const previous = matched.get(key);
      if (previous) return previous.request === serial ? appJson(previous.result, ctx.mode) : error(409, 'Draft fixture policy: this key belongs to a different match payload.');
      if (!member(ctx.user.id, body.server_id) || !Array.isArray(body.teams) || body.teams.length !== 2 || body.teams.some(team => !Array.isArray(team) || team.length !== 5) || ![1, 2].includes(body.winner)) return error(400, 'A match needs two five-player teams and a winner.');
      const players = body.teams.flat();
      if (new Set(players).size !== 10 || players.some(id => !users.some(user => user.id === id) || !member(id, body.server_id))) return error(400, 'All ten players must be distinct members of this server.');
      const serverRatings = ratings.get(body.server_id)!;
      const results = body.teams.flatMap((team, index) => team.map(userId => {
        const teamNumber: 1 | 2 = index === 0 ? 1 : 2;
        const before = serverRatings.get(userId)!;
        // Fixed synthetic delta only. Daniel/Ethan own the real shared Elo function.
        const after = before + (body.winner === teamNumber ? 16 : -16);
        serverRatings.set(userId, after);
        return { user_id: userId, team: teamNumber, mmr_before: before, mmr_after: after };
      }));
      const summaryChannel = channels.find(channel => channel.server_id === body.server_id && channel.name === 'match-results')!;
      const summary = { id: (++nextMessageId).toString(), channel_id: summaryChannel.id, content: `Team ${body.winner} won the match. Good game, everyone.`, created_at: new Date().toISOString(), authorId: ctx.user.id };
      messages.get(summaryChannel.id)!.unshift(summary);
      const result: MatchResult = { id: (++nextMatchId).toString(), server_id: body.server_id, created_at: summary.created_at, players: results, summary_message: message(summary, body.server_id) };
      matched.set(key, { request: serial, result });
      return appJson(result, ctx.mode, 201);
    }),
    http.post('/api/explain', async ({ request }) => {
      const ctx = context(request); if (ctx instanceof Response) return ctx;
      const body = await request.json() as { query_name?: string; params?: unknown[]; mode_or_step?: Mode };
      const query = queryManifest.queries.find(query => query.name === body.query_name);
      if (!query) return error(404, 'unknown query');
      if (!Array.isArray(body.params) || !body.mode_or_step || !modes.includes(body.mode_or_step) || body.mode_or_step !== ctx.mode) return error(400, 'Provide a parameter array and an available mode matching X-DB-Mode.');
      const step = (queryManifest.aliases as Record<string, string>)[body.mode_or_step] ?? body.mode_or_step;
      const variant = query.variants.find(variant => variant.steps.includes(step));
      if (!variant) return error(404, 'query has no variant for this step');
      if (body.params.length !== query.parameters.length) return error(400, `${query.name} takes ${query.parameters.length} params, got ${body.params.length}`);
      const baseline = variant.file.endsWith('__raw.sql');
      return appJson([{ Plan: { 'Node Type': baseline ? 'Seq Scan' : 'Index Only Scan', 'Relation Name': baseline ? 'messages_raw' : 'messages', 'Actual Rows': 50, 'Shared Read Blocks': baseline ? 1420 : 12 }, 'Planning Time': 0.4, 'Execution Time': baseline ? 121.3 : 12.3, synthetic: true }], body.mode_or_step);
    }),
    http.post('/runner/runs', async ({ request }) => {
      if (!sessionOnly(request)) return error(403, 'Refresh the draft operator session.');
      if (activeRun && runs.get(activeRun)?.record.status === 'running') return HttpResponse.json({ error: 'A synthetic run is already active.', id: activeRun }, { status: 409 });
      const body = await request.json() as RunRequest;
      if (!['mixed-traffic', 'chat-flood', 'thundering-herd', 'match-burst'].includes(body.preset) || !/^(mode[123]|A(?:0|1|1b|2|3|4|5|6|7|8|8b|10|11|12|13))$/.test(body.mode_or_step) || !Array.isArray(body.rate_ladder) || body.rate_ladder.length === 0 || body.rate_ladder.some(rate => !Number.isInteger(rate) || rate < 1 || rate > 1500) || typeof body.duration !== 'string' || parseDurationMs(body.duration) === null) return error(400, 'Invalid draft run preset, mode, ladder or positive duration.');
      const id = `20261215T120000Z-${(++runCounter).toString(16).padStart(6, '0')}`;
      const record: RunRecord = { id, status: 'running', started_at: new Date().toISOString(), finished_at: null, request: body, summary: null };
      const run: { record: RunRecord; events: RunEvent[]; subscribers: Set<ReadableStreamDefaultController<Uint8Array>>; timer?: ReturnType<typeof setInterval> } = { record, events: [], subscribers: new Set() };
      runs.set(id, run); activeRun = id;
      let tick = 0;
      const timer = run.timer = setInterval(() => {
        const rateIndex = Math.min(body.rate_ladder.length - 1, Math.floor(tick * body.rate_ladder.length / 4));
        const event = { t: Math.floor(Date.now() / 1000), rps: body.rate_ladder[rateIndex], p95_ms: [42.5, 47.1, 45.8, 46.2][tick], error_rate: 0 };
        run.events.push(event);
        for (const subscriber of run.subscribers) subscriber.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        tick += 1;
        if (tick === 4) {
          clearInterval(timer);
          run.record.status = 'passed'; run.record.finished_at = new Date().toISOString();
          run.record.summary = { synthetic: true, note: 'Compressed-time UI fixture. No k6 process or benchmark ran.', metrics: { http_reqs: { count: 1200 } } };
          activeRun = null;
          for (const subscriber of run.subscribers) { subscriber.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify(run.record.summary)}\n\n`)); subscriber.close(); }
          run.subscribers.clear();
        }
      }, 300);
      return HttpResponse.json({ id }, { status: 201 });
    }),
    http.get('/runner/runs/:id', ({ request, params }) => {
      if (!sessionOnly(request)) return error(403, 'Refresh the draft operator session.');
      const run = runs.get(String(params.id));
      return run ? HttpResponse.json(run.record) : error(404, 'Synthetic run record not found.');
    }),
    http.post('/runner/runs/:id/cancel', ({ request, params }) => {
      if (!sessionOnly(request)) return error(403, 'Refresh the draft operator session.');
      const run = runs.get(String(params.id)); if (!run) return error(404, 'Synthetic run record not found.');
      if (run.record.status !== 'running') return HttpResponse.json({ error: 'run is not active', id: run.record.id, status: run.record.status }, { status: 409 });
      clearInterval(run.timer);
      run.record.status = 'cancelled'; run.record.finished_at = new Date().toISOString();
      run.record.summary = { synthetic: true, note: 'Cancelled compressed-time UI fixture.' };
      activeRun = null;
      for (const subscriber of run.subscribers) { subscriber.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify(run.record.summary)}\n\n`)); subscriber.close(); }
      run.subscribers.clear();
      return HttpResponse.json(run.record, { status: 202 });
    }),
    http.get('/runner/runs/:id/stream', ({ request, params }) => {
      if (!sessionOnly(request)) return error(403, 'Refresh the draft operator session.');
      const run = runs.get(String(params.id)); if (!run) return error(404, 'Synthetic run record not found.');
      let subscriber: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          subscriber = controller;
          if (run.record.status !== 'running') { controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify(run.record.summary)}\n\n`)); controller.close(); }
          else run.subscribers.add(controller);
        },
        cancel() { run.subscribers.delete(subscriber); },
      });
      return new HttpResponse(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
    }),
  ];
  return handlers;
}
