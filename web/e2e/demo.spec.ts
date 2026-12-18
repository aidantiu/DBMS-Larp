import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const isStart = (url: string, method: string) => new URL(url).pathname === '/demo-runner/runs' && method === 'POST';

test('a public demo run survives sidebar navigation, cancels only once and downloads its cancelled record', async ({ page }) => {
  const starts: string[] = [];
  const cancels: string[] = [];
  page.on('request', request => {
    if (isStart(request.url(), request.method())) starts.push(request.url());
    if (new URL(request.url()).pathname.endsWith('/cancel') && request.method() === 'POST') cancels.push(request.url());
  });

  await page.goto('/demo');
  await expect(page.getByRole('heading', { name: 'Live load test', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Faker fixture', exact: true })).toHaveCount(0);
  await page.getByRole('radio', { name: /^Before optimization/ }).check();
  await page.getByRole('button', { name: 'Start load test', exact: true }).click();
  const facts = page.getByRole('region', { name: 'Run facts', exact: true });
  await expect(facts.locator('[data-status="running"]')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Ladder rungs', exact: true }).getByRole('listitem')).toHaveCount(4);

  const navigation = page.getByRole('navigation', { name: 'Admin', exact: true });
  await navigation.getByRole('link', { name: 'Monitoring', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DBMS / Host A', exact: true })).toBeVisible();
  await navigation.getByRole('link', { name: 'Live load test', exact: true }).click();
  await expect(facts.locator('[data-status="running"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start load test', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(facts.locator('[data-status="cancelled"]')).toBeVisible();
  await expect(facts).toContainText('cancelled: not valid evidence');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  expect(starts).toHaveLength(1);
  expect(cancels).toHaveLength(1);

  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Prometheus snapshot (JSON)', exact: true }).click();
  const download = await downloaded;
  const file = await download.path();
  expect(file).not.toBeNull();
  const snapshot = JSON.parse(await readFile(file!, 'utf8')) as {
    run: { id: string; status: string; request: { mode_or_step: string } };
    range: { start: number; end: number; step: number };
    queries: { key: string; expr: string }[];
    series: { rps: unknown[]; p95: unknown[]; errors: unknown[] };
  };
  expect(download.suggestedFilename()).toBe(`prometheus-${snapshot.run.id}.json`);
  expect(snapshot.run).toMatchObject({ status: 'cancelled', request: { mode_or_step: 'mode1' } });
  expect(snapshot.range.end).toBeGreaterThan(snapshot.range.start);
  expect(snapshot.range.step).toBe(5);
  expect(snapshot.queries.map(query => query.key)).toEqual(['rps', 'p95', 'errors']);
  expect(snapshot.queries.find(query => query.key === 'p95')?.expr).toContain('histogram_quantile(0.95');
  expect(snapshot.series).toEqual({ rps: expect.any(Array), p95: expect.any(Array), errors: expect.any(Array) });
});

test('the Mode 2 ladder finishes with k6 summary and both original dashboard panes', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/demo');
  await expect(page.getByRole('radio', { name: /^After optimization/ })).toBeChecked();
  await page.getByRole('button', { name: 'Start load test', exact: true }).click();
  const facts = page.getByRole('region', { name: 'Run facts', exact: true });
  await expect(page.getByRole('list', { name: 'Ladder rungs', exact: true }).getByRole('listitem')).toHaveCount(6);
  await expect(facts.locator('[data-status="passed"]')).toBeVisible({ timeout: 20_000 });
  await expect(facts.getByRole('heading', { name: 'Evidence', exact: true })).toBeVisible();
  await expect(facts.getByRole('term').filter({ hasText: /^Average client RPS$/ }).locator('..').getByRole('definition')).toHaveText('450');
  await expect(facts.getByRole('term').filter({ hasText: /^Client p95 \(k6\)$/ }).locator('..').getByRole('definition')).toHaveText('61.2 ms');
  await expect(page.getByRole('region', { name: 'Grafana dashboard panels', exact: true }).getByRole('img', { name: 'Time series chart', exact: true }).first()).toBeVisible();
  const raw = page.getByRole('region', { name: 'Raw Prometheus queries', exact: true });
  await expect(raw.getByRole('region', { name: 'Server RPS', exact: true })).toBeVisible();
  await expect(raw.locator('pre').filter({ hasText: 'http_request_duration_seconds_count' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start load test', exact: true })).toBeEnabled();
});
