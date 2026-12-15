import { expect, test, type Page, type Request } from '@playwright/test';

async function connect(page: Page, path = '/app') {
  await page.goto(path);
  await page.getByRole('button', { name: 'Use Faker fixture' }).click();
}

const serverOne = '1789000000000000001';
const generalOne = '1789000000000000030';

test('history uses OFFSET before A3 and string keyset cursors in tuned modes', async ({ page }) => {
  await connect(page);
  await expect(page.getByRole('heading', { name: '# general', exact: true })).toBeVisible();
  const modeControl = page.locator('.topbar').getByRole('combobox');
  for (const mode of ['1', 'A1b', 'A2', 'A3', '2']) {
    await modeControl.selectOption(mode);
    const older = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === `/api/channels/${generalOne}/messages`
        && request.headers()['x-db-mode'] === mode
        && (mode === '1' || mode === 'A1b' || mode === 'A2' ? url.searchParams.get('page') === '2' : url.searchParams.has('before'));
    });
    await page.getByRole('button', { name: 'Load older messages', exact: true }).click();
    const request = await older;
    if (mode === 'A3' || mode === '2') expect(new URL(request.url()).searchParams.get('before')).toMatch(/^178923456789012\d+$/);
    await expect(page.getByText('[synthetic 1] The channel page keeps author ranks current.', { exact: true })).toBeAttached();
  }
});

test('committed messages stay isolated by server and selected identity', async ({ page }) => {
  await connect(page);
  await expect(page.getByRole('heading', { name: '# general', exact: true })).toBeVisible();
  const message = 'Joshua frontend smoke: one committed message.';
  await page.getByRole('textbox', { name: 'Message #general', exact: true }).fill(message);
  const committed = page.waitForResponse(response => new URL(response.url()).pathname === `/api/channels/${generalOne}/messages` && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const result = await (await committed).json() as { id: string };
  expect(result.id).toMatch(/^1789\d+$/);
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: `Committed message ${result.id}` })).toBeVisible();
  await page.getByRole('navigation', { name: 'Servers', exact: true }).getByRole('link', { name: 'LEC community', exact: true }).click();
  await expect(page.locator('.ws-server-name')).toHaveText('LEC community');
  await expect(page.getByText(message, { exact: true })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Servers', exact: true }).getByRole('link', { name: 'LCK community', exact: true }).click();
  await expect(page.getByText(message, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Change demo user', exact: true }).click();
  await page.getByRole('button', { name: 'Use Chovy fixture' }).click();
  await expect(page.getByRole('heading', { name: 'Server link not available' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Servers', exact: true }).getByRole('link', { name: 'LCK community', exact: true })).toHaveCount(0);
  await expect(page.getByText(message, { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open my first server' }).click();
  await expect(page.locator('.ws-profile')).toContainText('Chovy');
  await expect(page.locator('.ws-server-name')).toHaveText('LEC community');
  await expect(page.getByText(message, { exact: true })).toHaveCount(0);
});

test('a committed match refreshes ranks and its results channel', async ({ page }) => {
  await connect(page);
  await expect(page.locator('.ws-profile')).toContainText('1873 MMR');
  await page.getByRole('button', { name: 'Simulate match', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Simulate match', exact: true });
  await dialog.getByRole('button', { name: 'Fill from top ten' }).click();
  await dialog.getByRole('radio', { name: 'Team 1', exact: true }).check();
  const committed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/matches' && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Submit match', exact: true }).click();
  const result = await (await committed).json() as { summary_message: { content: string } };
  await expect(dialog.getByRole('status')).toContainText('Match committed');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('.ws-profile')).toContainText('1889 MMR');
  await expect(page.locator('.ws-board li').filter({ hasText: 'Faker' })).toContainText('1889');
  await page.getByRole('link', { name: '# match-results', exact: true }).click();
  await expect(page.getByText(result.summary_message.content, { exact: true })).toBeVisible();
});

test('the runner can disconnect, reconnect and recover a completed run without another POST', async ({ page }) => {
  await connect(page, '/admin');
  const starts: Request[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/runner/runs' && request.method() === 'POST') starts.push(request); });
  await page.getByRole('button', { name: 'Simulate load run', exact: true }).click();
  await expect(page.locator('.admin-metrics dd').nth(1)).toHaveText(/^\d+\.\d ms$/);
  await page.getByRole('button', { name: 'Stop watching', exact: true }).click();
  await expect(page.locator('.admin-status')).toContainText('Not watching');
  await expect(page.locator('[data-stale="true"]')).toContainText('Stale');
  await page.locator('.topbar').getByRole('combobox').selectOption('A3');
  await expect(page.locator('.admin-run-line')).toContainText('Mode 2');
  await expect(page.getByText('This run keeps its original mode.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect stream', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Final status: passed' })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('run');
  expect(id).toMatch(/^\d{8}T\d{6}Z-[a-f0-9]{6}$/);
  await expect(page.getByLabel('Run summary')).toContainText('"synthetic": true');
  await page.locator('.primary-nav a[href="/app"]').click();
  await expect(page.getByRole('heading', { name: '# general', exact: true })).toBeVisible();
  await page.locator('.primary-nav a[href="/admin"]').click();
  await page.getByLabel('Observe a run by ID', { exact: true }).fill(id!);
  await page.getByRole('button', { name: 'Observe run', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Final status: passed' })).toBeVisible();
  expect(starts).toHaveLength(1);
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
  for (const request of explains) {
    const body = request.postDataJSON() as { params: unknown[]; mode_or_step: string };
    expect(body.params[0]).toBe('1789000000000000030');
    expect(request.headers()['x-db-mode']).toBe(body.mode_or_step);
  }
});

test('mobile navigation, composition and modal dismissal stay usable without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  await expect(page.getByRole('heading', { name: '# general', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message #general', exact: true }).fill('Mobile committed fixture message.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Mobile committed fixture message.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Leaderboard', exact: true }).click();
  await page.getByRole('button', { name: 'Simulate match', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Simulate match', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('invalid deep links remain explicit errors instead of selecting a different channel', async ({ page }) => {
  await connect(page, `/app/servers/${serverOne}/channels/9223372036854775808`);
  await expect(page.getByRole('heading', { name: 'Channel link not available' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message #general' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Open #general', exact: true }).click();
  await expect(page.getByRole('heading', { name: '# general', exact: true })).toBeVisible();
});

test('a production build fails closed without the operator gateway and does not start draft mocks', async ({ page }) => {
  await page.goto('http://127.0.0.1:4173/app');
  await expect(page.getByRole('heading', { name: 'Operator session unavailable' })).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Faker fixture' })).toHaveCount(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
