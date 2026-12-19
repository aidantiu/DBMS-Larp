import { expect, test, type Page, type Request } from '@playwright/test';
import {
  channelHeading, connect, currentUser, fakerId, generalOne, hasNoHorizontalOverflow, isMatchPost, isMessageRead, messageRow,
  oldestId, openSettingsSection, openWithSettingsLink, prepareTopTenMatch, profileMmr, selectMode, serverOne, settingsDialog,
  settingsHeading, settingsSection, type MatchResponse,
} from './support';

interface MessagePageBody { messages: { id: string }[] }

/** Switches mode through the hidden DBMS controls, then reads one older page in that mode. */
async function readOlderHistory(page: Page, mode: string, pagination: 'offset' | 'keyset') {
  const latest = page.waitForResponse(response => isMessageRead(response, mode, 'latest'));
  await selectMode(page, mode);
  const latestBody = await (await latest).json() as MessagePageBody;
  const latestOldest = oldestId(latestBody);
  await expect(messageRow(page, latestOldest)).toBeAttached();

  const older = page.waitForResponse(response => isMessageRead(response, mode, 'older'));
  await page.getByRole('button', { name: 'Load older messages', exact: true }).click();
  const response = await older;
  const params = new URL(response.url()).searchParams;
  if (pagination === 'offset') {
    expect(params.get('page')).toBe('2');
    expect(params.has('before')).toBe(false);
  } else {
    // The cursor is the exact 19-digit string ID of the oldest loaded row, never a rounded number.
    expect(params.get('before')).toBe(latestOldest);
    expect(params.has('page')).toBe(false);
  }
  const olderOldest = oldestId(await response.json() as MessagePageBody);
  expect(BigInt(olderOldest) < BigInt(latestOldest)).toBe(true);
  await expect(messageRow(page, olderOldest)).toBeAttached();
  await expect(messageRow(page, latestOldest)).toBeAttached();
}

test('history uses OFFSET page numbers in modes 1, A1b and A2', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  for (const mode of ['1', 'A1b', 'A2']) await readOlderHistory(page, mode, 'offset');
});

test('history uses exact string keyset cursors in modes A3 and 2', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  for (const mode of ['A3', '2']) await readOlderHistory(page, mode, 'keyset');
});

test('committed messages stay isolated by server and selected identity', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const credits = page.locator('footer[aria-label="Data attribution"]');
  await expect(credits.getByRole('link', { name: 'Oracle’s Elixir', exact: true })).toHaveAttribute('href', 'https://oracleselixir.com/');
  await expect(credits.getByRole('link', { name: 'Leaguepedia', exact: true })).toHaveAttribute('href', 'https://lol.fandom.com/');
  const text = 'Joshua frontend smoke: one committed message.';
  const composer = page.getByRole('textbox', { name: 'Message #general', exact: true });
  await composer.fill(text);
  const committed = page.waitForResponse(response => new URL(response.url()).pathname === `/api/channels/${generalOne}/messages` && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const result = await (await committed).json() as { id: string };
  expect(result.id).toMatch(/^1789\d+$/);
  const sent = messageRow(page, result.id);
  await expect(sent).toBeVisible();
  await expect(sent).toContainText(text);
  await expect(composer).toHaveValue('');
  await expect(page.getByRole('status').filter({ hasText: `Committed message ${result.id}` })).toBeAttached();

  const servers = page.getByRole('navigation', { name: 'Servers', exact: true });
  await servers.getByRole('link', { name: 'LEC community', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'LEC community', exact: true })).toBeVisible();
  await expect(channelHeading(page)).toBeVisible();
  await expect(page.getByText(text, { exact: true })).toHaveCount(0);
  await servers.getByRole('link', { name: 'LCK community', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'LCK community', exact: true })).toBeVisible();
  await expect(sent).toBeVisible();

  const settings = await openSettingsSection(page, 'Account');
  await expect(settings).toContainText('Faker');
  await expect(settings).toContainText(fakerId);
  await settings.getByRole('button', { name: 'Change player', exact: true }).click();
  await expect(settingsDialog(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Use Chovy fixture', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Server link not available' })).toBeVisible();
  await expect(servers.getByRole('link', { name: 'LCK community', exact: true })).toHaveCount(0);
  await expect(page.getByText(text, { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open my first server' }).click();
  await expect(currentUser(page)).toContainText('Chovy');
  await expect(page.getByRole('heading', { name: 'LEC community', exact: true })).toBeVisible();
  await expect(channelHeading(page)).toBeVisible();
  await expect(page.getByText(text, { exact: true })).toHaveCount(0);
  await expect(messageRow(page, result.id)).toHaveCount(0);
});

test('a match previews without posting, posts once on Skip preview, and its response refreshes ranks and results', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const before = await profileMmr(page);
  const posts: Request[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/matches' && request.method() === 'POST') posts.push(request); });

  const dialog = await prepareTopTenMatch(page);
  await dialog.getByRole('button', { name: 'Start match', exact: true }).click();
  const progress = dialog.getByRole('progressbar', { name: 'Preview progress', exact: true });
  await expect(progress).toBeVisible();
  await expect(progress).toHaveAttribute('aria-valuenow', /^[1-9]\d*$/);
  expect(posts, 'the cosmetic preview has advanced without sending anything').toHaveLength(0);
  // Ranks change only from the server's answer, never optimistically during the preview.
  await expect(page.getByRole('region', { name: 'Current user', exact: true, includeHidden: true })).toContainText(`${before} MMR`);

  const committed = page.waitForResponse(isMatchPost);
  await dialog.getByRole('button', { name: 'Skip preview', exact: true }).click();
  const result = await (await committed).json() as MatchResponse;
  expect(posts).toHaveLength(1);
  const mine = result.players.find(row => row.user_id === fakerId);
  if (!mine) throw new Error('Faker is missing from the committed lineup');
  expect(mine).toMatchObject({ team: 1, mmr_before: before });
  expect(mine.mmr_after).toBeGreaterThan(before);
  await expect(progress).toHaveCount(0);
  await expect(dialog.getByRole('status').filter({ hasText: 'Match committed' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect(currentUser(page)).toContainText(`${mine.mmr_after} MMR`);
  await expect(page.getByRole('list', { name: /^Top \d+ players in LCK community$/ }).getByRole('listitem').filter({ hasText: 'Faker' }))
    .toContainText(`${mine.mmr_after} MMR`);
  await page.getByRole('link', { name: '# match-results', exact: true }).click();
  await expect(channelHeading(page, 'match-results')).toBeVisible();
  const summary = messageRow(page, result.summary_message.id);
  await expect(summary).toBeVisible();
  await expect(summary).toContainText(result.summary_message.content);
  expect(posts).toHaveLength(1);
});

test('the runner can disconnect, reconnect and recover a completed run without another POST', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  await openWithSettingsLink(page, 'Benchmark console');
  await expect(page.getByRole('heading', { name: 'Benchmark console', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('combobox', { name: 'Request mode', exact: true }).selectOption('A1b');
  const starts: Request[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/runner/runs' && request.method() === 'POST') starts.push(request); });
  await page.getByRole('button', { name: 'Simulate load run', exact: true }).click();
  const runner = page.getByRole('region', { name: 'Load runner', exact: true });
  await expect(runner.getByRole('term').filter({ hasText: /^Client p95$/ }).locator('..').getByRole('definition')).toHaveText(/^\d+\.\d ms$/);
  await page.getByRole('button', { name: 'Stop watching', exact: true }).click();
  await expect(runner.getByRole('status').filter({ hasText: 'Not watching' })).toContainText('Not watching');
  await expect(page.locator('[data-stale="true"]')).toContainText('Stale');

  await selectMode(page, 'A3');
  await expect(runner.getByText('A1b · Remove seeded bloat', { exact: true })).toBeVisible();
  await expect(page.getByText('This run keeps its original mode.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect stream', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Final status: passed' })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('run');
  expect(id).toMatch(/^\d{8}T\d{6}Z-[a-f0-9]{6}$/);
  await expect(page.getByLabel('Run summary')).toContainText('"synthetic": true');

  const adminNavigation = page.getByRole('navigation', { name: 'Admin', exact: true });
  await adminNavigation.getByRole('link', { name: 'Monitoring', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DBMS / Host A', level: 1 })).toBeVisible();
  await adminNavigation.getByRole('link', { name: 'Benchmark console', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Final status: passed' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('run')).toBe(id);

  await openWithSettingsLink(page, 'Workspace');
  await expect(channelHeading(page)).toBeVisible();
  await openWithSettingsLink(page, 'Benchmark console');
  await page.getByLabel('Observe a run by ID', { exact: true }).fill(id!);
  await page.getByRole('button', { name: 'Observe run', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Final status: passed' })).toBeVisible();
  expect(starts).toHaveLength(1);
  expect(starts[0].postDataJSON()).toMatchObject({ mode_or_step: 'A1b' });
});

test('EXPLAIN rejects imprecise IDs and sends each submitted mode explicitly', async ({ page }) => {
  await connect(page, '/admin');
  const explains: Request[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/explain') explains.push(request); });
  const params = page.getByLabel('Parameters (JSON array)', { exact: true });
  await params.fill('[1789000000000000030, 50]');
  await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Quote database IDs as strings');
  expect(explains).toHaveLength(0);
  await params.fill('["1789000000000000030", 50]');
  await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
  await expect(page.getByLabel('Left raw plan')).toContainText('Seq Scan');
  await expect(page.getByLabel('Right raw plan')).toContainText('Index Only Scan');
  expect(explains).toHaveLength(2);

  const left = page.getByLabel('Left raw plan').locator('..');
  await page.getByRole('combobox', { name: 'Left mode', exact: true }).selectOption('A1b');
  await expect(left).toContainText('The inputs above changed after this plan was requested.');
  await expect(left.getByRole('heading')).toHaveText('Mode 1 · Denormalized baseline');
  await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
  await expect(left.getByRole('heading')).toHaveText('A1b · Remove seeded bloat');
  await expect(page.getByLabel('Left raw plan')).toContainText('Seq Scan');
  await expect(left).not.toContainText('The inputs above changed');
  expect(explains).toHaveLength(4);

  await page.getByRole('combobox', { name: 'Query name', exact: true }).fill('channel_history_offset');
  await params.fill('["1789000000000000030", 2, 50]');
  await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
  await expect(page.getByLabel('Left raw plan')).toContainText('Seq Scan');
  await expect(page.getByRole('alert')).toContainText('query has no variant for this step');

  await page.getByRole('combobox', { name: 'Right mode', exact: true }).selectOption('A2');
  await params.fill('["1789000000000000030", 2]');
  await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(2);
  for (const alert of await page.getByRole('alert').all()) await expect(alert).toContainText('takes 3 params, got 2');
  expect(explains).toHaveLength(8);
  for (const request of explains) {
    const body = request.postDataJSON() as { params: unknown[]; mode_or_step: string };
    expect(body.params[0]).toBe('1789000000000000030');
    expect(request.headers()['x-db-mode']).toBe(body.mode_or_step);
  }
  expect(new Set(explains.map(request => request.headers()['x-db-mode']))).toEqual(new Set(['1', '2', 'A1b', 'A2']));
});

test('mobile composition, leaderboard and match modal dismissal stay usable without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const text = 'Mobile committed fixture message.';
  await page.getByRole('textbox', { name: 'Message #general', exact: true }).fill(text);
  const committed = page.waitForResponse(response => new URL(response.url()).pathname === `/api/channels/${generalOne}/messages` && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const { id } = await (await committed).json() as { id: string };
  await expect(messageRow(page, id)).toBeVisible();
  await expect(messageRow(page, id)).toContainText(text);
  await page.getByRole('button', { name: 'Leaderboard', exact: true }).click();
  await expect(page.getByRole('complementary', { name: /^Leaderboard/ })).toBeVisible();
  await page.getByRole('button', { name: 'Play match', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Play match', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await hasNoHorizontalOverflow(page)).toBe(true);
});

test('invalid deep links remain explicit errors instead of selecting a different channel', async ({ page }) => {
  await connect(page, `/app/servers/${serverOne}/channels/9223372036854775808`);
  await expect(page.getByRole('heading', { name: 'Channel link not available' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message #general' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open #general', exact: true }).click();
  await expect(channelHeading(page)).toBeVisible();
});

test('/admin links to the Grafana-identical monitoring dashboards with each panel\'s PromQL', async ({ page }) => {
  await connect(page, '/admin');
  const navigation = page.getByRole('navigation', { name: 'Admin', exact: true });
  const consoleLink = navigation.getByRole('link', { name: 'Benchmark console', exact: true });
  const monitoringLink = navigation.getByRole('link', { name: 'Monitoring', exact: true });
  await expect(consoleLink).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.getByText(/No Grafana link configured|VITE_GRAFANA_URL|Real integration and approvals|Suggested names|ADR-0025 default/)).toHaveCount(0);
  await monitoringLink.click();
  await expect(page).toHaveURL(/\/admin\/metrics$/);
  await expect(monitoringLink).toHaveAttribute('aria-current', 'page');
  await expect(consoleLink).not.toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'DBMS / Host A', level: 1 })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Synthetic, not benchmark evidence.');

  const rps = page.getByRole('region', { name: 'Requests per second (total)', exact: true });
  await expect(rps.getByRole('img', { name: 'Time series chart' }).locator('path')).not.toHaveCount(0);
  await expect(rps.getByRole('row', { name: /^rps/ })).toContainText('req/s');
  await page.getByRole('button', { name: 'PromQL for Requests per second (total)', exact: true }).click();
  await expect(page.getByRole('region', { name: 'PromQL for Requests per second (total)', exact: true }))
    .toContainText('sum(rate(http_request_duration_seconds_count{job="dbms-api",mode=~".*",step=~".*",route=~".*"}[1m]))');

  // Variables are interpolated into the query the proxy runs.
  await page.locator('[data-monitor-variable] summary').filter({ hasText: 'mode' }).click();
  const query = page.waitForRequest(request => new URL(request.url()).pathname === '/monitoring/query' && new URL(request.url()).searchParams.getAll('var-mode').includes('2'));
  // The URL update runs in a transition, so assert the settled state instead of using check().
  await page.getByRole('checkbox', { name: '2', exact: true }).click();
  await query;
  await expect(page.getByRole('checkbox', { name: '2', exact: true })).toBeChecked();
  await expect(page).toHaveURL(/var-mode=2/);

  // The ablation rows repeat their panels per step value.
  await page.getByRole('combobox', { name: /^Time range/ }).selectOption('now-1h');
  await expect(page).toHaveURL(/from=now-1h/);
  for (const step of ['A0', 'A11']) {
    await expect(page.getByRole('region', { name: `p95: ${step}`, exact: true }).getByRole('row', { name: /^SLO p95 200 ms/ })).toContainText('200 ms');
    await expect(page.getByRole('region', { name: `RPS: ${step}`, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('region', { name: 'Top statements by total time (5m)', exact: true }).getByRole('columnheader', { name: 'Total time (5m)' })).toBeVisible();
  expect(await hasNoHorizontalOverflow(page)).toBe(true);

  await consoleLink.click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Benchmark console', exact: true })).toBeVisible();
  await expect(consoleLink).toHaveAttribute('aria-current', 'page');

  await monitoringLink.click();
  await expect(page.getByRole('combobox', { name: /^Time range/ })).toHaveValue('now-1h');
  expect(new URL(page.url()).searchParams.getAll('var-mode')).toEqual(['2']);
  // Selecting the current destination must not reset its query parameters.
  await monitoringLink.click();
  await expect(page.getByRole('combobox', { name: /^Time range/ })).toHaveValue('now-1h');
  expect(new URL(page.url()).searchParams.getAll('var-mode')).toEqual(['2']);
});

test('a production build serves the monitoring page without a session and reports a missing upstream', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173/admin/metrics');
  await expect(page.getByRole('heading', { name: 'DBMS / Host A', level: 1 })).toBeVisible();
  await expect(page.getByRole('note')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'API up', exact: true })).toContainText('Monitoring is not configured on this server');
});

test('a production build fails closed without the operator gateway and does not start draft mocks', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173/app');
  await expect(page.getByRole('heading', { name: 'Operator session unavailable' })).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Faker fixture' })).toHaveCount(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);

  // Settings stays reachable and reports the failure honestly: no demo label, no online claim.
  await page.getByRole('button', { name: 'User settings', exact: true }).click();
  const settings = settingsDialog(page);
  await settingsSection(settings, 'Connection').click();
  await expect(settingsHeading(settings, 'Connection')).toBeVisible();
  await expect(settings.getByRole('status')).toHaveText('Offline');
  await expect(settings).toContainText('VPC health is not exposed');
  await expect(settings).not.toContainText('Gateway online');
  await expect(settings).not.toContainText('Local demo');
});
