import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, ApiError, getOperatorSession, parseServerTiming, SseDecoder, streamRun, type RequestScope } from './http';

const scope: RequestScope = { userId: '1789000000000000011', mode: '2', csrfToken: 'draft-token' };
afterEach(() => vi.unstubAllGlobals());

describe('scoped browser requests', () => {
  it('keeps wide IDs, explicit mode and idempotency keys intact and never signs in the browser', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: '1789234567890123456' }), { status: 201, headers: { 'Content-Type': 'application/json', 'Server-Timing': 'db;dur=12.3, total;dur=14.8' } }));
    vi.stubGlobal('fetch', fetcher);
    const result = await apiRequest<{ id: string }>(scope, '/matches', { method: 'POST', body: { server_id: '1789000000000000001' }, idempotencyKey: 'one-result' });
    const [url, options] = fetcher.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(options.headers);
    expect(url).toBe('/api/matches');
    expect(headers.get('X-User-Id')).toBe('1789000000000000011');
    expect(headers.get('X-DB-Mode')).toBe('2');
    expect(headers.get('X-Operator-CSRF')).toBe('draft-token');
    expect(headers.get('Idempotency-Key')).toBe('one-result');
    expect(headers.has('X-Signature')).toBe(false);
    expect(headers.has('X-Nonce')).toBe(false);
    expect(JSON.parse(String(options.body))).toEqual({ server_id: '1789000000000000001' });
    expect(result.data.id).toBe('1789234567890123456');
    expect(result.timing).toEqual({ db: 12.3, total: 14.8 });
  });

  it('surfaces a failed write without retrying or substituting mock success', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Commit state unknown' }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetcher);
    await expect(apiRequest(scope, '/channels/1789000000000000030/messages', { method: 'POST', body: { content: 'one message' } })).rejects.toMatchObject({ status: 503, message: 'Commit state unknown' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects a successful HTML fallback instead of accepting it as API data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>app shell</html>', { headers: { 'Content-Type': 'text/html' } })));
    await expect(apiRequest(scope, '/me')).rejects.toBeInstanceOf(ApiError);
  });

  it('does not invent timings when headers are absent', () => {
    expect(parseServerTiming(null)).toEqual({});
    expect(parseServerTiming('db;dur=0, queue;dur=1.25, total;dur=14.8')).toEqual({ db: 0, queue: 1.25, total: 14.8 });
  });
});

describe('operator session bootstrap', () => {
  it('shares cookie creation across an aborted mount and its replacement so CSRF matches the issued session', async () => {
    const pending = Promise.withResolvers<Response>();
    const fetcher = vi.fn().mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(new Response(JSON.stringify({ csrf_token: 'different-racing-cookie', expires_at: '2026-12-19T00:00:00Z', configured_api_modes: ['2'] }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetcher);
    const oldMount = new AbortController();
    const first = getOperatorSession(oldMount.signal);
    oldMount.abort();
    const replacement = getOperatorSession(new AbortController().signal);
    pending.resolve(new Response(JSON.stringify({ csrf_token: 'one-cookie-bound-token', expires_at: '2026-12-19T00:00:00Z', configured_api_modes: ['1', '2'] }), { headers: { 'Content-Type': 'application/json' } }));
    const [oldSession, session] = await Promise.all([first, replacement]);
    expect(oldSession.csrf_token).toBe(session.csrf_token);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('allows an explicit retry after a failed bootstrap rather than caching the rejected session', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ csrf_token: 'recovered-token', expires_at: '2026-12-19T00:00:00Z', configured_api_modes: [] }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetcher);
    await expect(getOperatorSession()).rejects.toMatchObject({ status: 503 });
    await expect(getOperatorSession()).resolves.toMatchObject({ csrf_token: 'recovered-token', configured_api_modes: [] });
  });
});

describe('runner event parsing', () => {
  it('handles split CRLF boundaries, comments and multiline data without emitting partial events', () => {
    const parser = new SseDecoder();
    expect(parser.push(': heartbeat\r')).toEqual([]);
    expect(parser.push('\ndata: {"rps":100,\r\ndata: "p95_ms":42}\r')).toEqual([]);
    expect(parser.push('\n\r\n')).toEqual([{ event: 'message', data: '{"rps":100,\n"p95_ms":42}' }]);
    expect(parser.push('event: done\ndata: null\n')).toEqual([]);
    expect(parser.push('\n')).toEqual([{ event: 'done', data: 'null' }]);
  });

  it('reads metrics and a final event using CSRF-bearing fetch, not EventSource', async () => {
    const encoded = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(encoded.encode('data: {"t":1,"rps":1000,"p95_ms":42.5,"error_rate":0}\n\nevent: done\ndata: {"synthetic":true}\n\n'));
      controller.close();
    } });
    const fetcher = vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetcher);
    const metric = vi.fn();
    expect(await streamRun(scope, '20261215T120000Z-000001', metric)).toEqual({ synthetic: true });
    expect(metric).toHaveBeenCalledWith({ t: 1, rps: 1000, p95_ms: 42.5, error_rate: 0 });
    expect(new Headers((fetcher.mock.calls[0][1] as RequestInit).headers).get('X-Operator-CSRF')).toBe('draft-token');
  });

  it('does not call an abruptly ended stream completed or invent zero metrics', async () => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })));
    const metric = vi.fn();
    await expect(streamRun(scope, '20261215T120000Z-000001', metric)).rejects.toThrow('without a final event');
    expect(metric).not.toHaveBeenCalled();
  });

  it('rejects invalid samples and closes the stream rather than leaving an unread connection open', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode('data: {"t":1,"rps":1000,"p95_ms":-1,"error_rate":0}\n\n')); },
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })));
    const metric = vi.fn();
    await expect(streamRun(scope, '20261215T120000Z-000001', metric)).rejects.toThrow(/metric/i);
    expect(metric).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
