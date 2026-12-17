import { expect, type Locator, type Page, type Response } from '@playwright/test';

export const fakerId = '1789000000000000011';
export const serverOne = '1789000000000000001';
export const generalOne = '1789000000000000030';

export async function connect(page: Page, path = '/app') {
  await page.goto(path);
  await page.getByRole('button', { name: 'Use Faker fixture', exact: true }).click();
}

export function channelHeading(page: Page, name = 'general') {
  return page.getByRole('heading', { name: `# ${name}`, exact: true, level: 1 });
}

export function settingsDialog(page: Page) {
  return page.getByRole('dialog', { name: 'User settings', exact: true });
}

export function currentUser(page: Page) {
  return page.getByRole('region', { name: 'Current user', exact: true });
}

/** The gear in the sidebar profile; on narrow screens it lives inside the server/channel panel. */
export function profileSettingsButton(page: Page) {
  return currentUser(page).getByRole('button', { name: 'User settings', exact: true });
}

export function settingsSection(settings: Locator, name: string) {
  return settings.getByRole('navigation', { name: 'Settings sections', exact: true }).getByRole('button', { name, exact: true });
}

export function settingsHeading(settings: Locator, name: string) {
  return settings.getByRole('heading', { name, exact: true, level: 1 });
}

/** Opens User settings from the profile gear and moves to `section` through the sidebar. */
export async function openSettingsSection(page: Page, section: string) {
  const settings = settingsDialog(page);
  await profileSettingsButton(page).click();
  await expect(settingsHeading(settings, 'Account')).toBeVisible();
  if (section !== 'Account') {
    await settingsSection(settings, section).click();
    await expect(settingsHeading(settings, section)).toBeVisible();
  }
  return settings;
}

/** The hidden operator shortcut. */
export async function openOperatorControls(page: Page) {
  const settings = settingsDialog(page);
  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settingsHeading(settings, 'DBMS controls')).toBeVisible();
  return settings;
}

export async function closeSettingsWithEscape(page: Page) {
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);
}

/** Ctrl+Shift+D, pick the request mode, Escape. */
export async function selectMode(page: Page, mode: string) {
  const settings = await openOperatorControls(page);
  await settings.getByRole('combobox', { name: /Request mode/ }).selectOption(mode);
  await closeSettingsWithEscape(page);
}

export async function openWithSettingsLink(page: Page, name: 'Workspace' | 'Benchmark console') {
  const settings = await openOperatorControls(page);
  await settings.getByRole('link', { name, exact: true }).click();
  await expect(settingsDialog(page)).toHaveCount(0);
}

export function messageRow(page: Page, id: string) {
  return page.locator(`.ws-message[data-message-id="${id}"]`);
}

export function isMessageRead(response: Response, mode: string, kind: 'latest' | 'older', channelId = generalOne) {
  const url = new URL(response.url());
  if (url.pathname !== `/api/channels/${channelId}/messages` || response.request().method() !== 'GET') return false;
  if (response.request().headers()['x-db-mode'] !== mode) return false;
  const older = url.searchParams.has('before') || url.searchParams.has('page');
  return kind === 'older' ? older : !older;
}

export function oldestId(body: { messages: { id: string }[] }): string {
  expect(body.messages.length).toBeGreaterThan(0);
  return body.messages.map(message => message.id).reduce((oldest, id) => BigInt(id) < BigInt(oldest) ? id : oldest);
}

export function isMatchPost(response: Response) {
  return new URL(response.url()).pathname === '/api/matches' && response.request().method() === 'POST';
}

export interface MatchResponse {
  players: { user_id: string; team: 1 | 2; mmr_before: number; mmr_after: number }[];
  summary_message: { id: string; content: string };
}

/** Rank and MMR currently shown in the profile, e.g. "Rank 5 · 1873 MMR". */
export async function profileMmr(page: Page): Promise<number> {
  await expect(currentUser(page)).toContainText(/Rank \d+ · \d+ MMR/);
  const text = await currentUser(page).textContent() ?? '';
  const match = /Rank \d+ · (\d+) MMR/.exec(text);
  if (!match) throw new Error(`Profile does not show a rank yet: "${text}"`);
  return Number(match[1]);
}

/** Opens Play match and prepares a deterministic lineup: the top ten split by the fixed pattern, Team 1 wins. */
export async function prepareTopTenMatch(page: Page) {
  await page.getByRole('button', { name: 'Play match', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Play match', exact: true });
  // The roster toggle keeps its state between matches in the same server; open it only when closed.
  const choose = dialog.getByRole('button', { name: 'Choose players', exact: true });
  if (await choose.getAttribute('aria-expanded') !== 'true') await choose.click();
  await expect(choose).toHaveAttribute('aria-expanded', 'true');
  await dialog.getByRole('button', { name: 'Fill from top ten', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Team 1', exact: true }).check();
  await expect(dialog.getByRole('button', { name: 'Start match', exact: true })).toBeEnabled();
  return dialog;
}

export interface Rgb { r: number; g: number; b: number; a: number }

export function parseColor(value: string): Rgb {
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
  if (!match) throw new Error(`Unsupported computed color "${value}"`);
  const alpha = match[4] === undefined ? 1 : match[4].endsWith('%') ? Number.parseFloat(match[4]) / 100 : Number(match[4]);
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: alpha };
}

/** WCAG relative luminance. */
export function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number) => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

export async function computedColor(locator: Locator, property: 'color' | 'backgroundColor'): Promise<string> {
  return locator.evaluate((element, name: 'color' | 'backgroundColor') => getComputedStyle(element)[name], property);
}

export async function computedFontSize(locator: Locator): Promise<string> {
  return locator.evaluate(element => getComputedStyle(element).fontSize);
}

export interface CssMotion { elements: number; maxTransitionMs: number; maxDelayMs: number; maxAnimationMs: number; moving: string[] }

/** Read-only scan of every element and pseudo-element's effective CSS transitions and animations. */
export async function cssMotion(page: Page): Promise<CssMotion> {
  return page.evaluate(() => {
    const toMs = (list: string) => Math.max(0, ...list.split(',').map(part => {
      const value = part.trim();
      return value.endsWith('ms') ? Number.parseFloat(value) : Number.parseFloat(value) * 1000;
    }).filter(Number.isFinite));
    const result = { elements: 0, maxTransitionMs: 0, maxDelayMs: 0, maxAnimationMs: 0, moving: [] as string[] };
    for (const element of document.querySelectorAll('*')) {
      result.elements += 1;
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(element, pseudo);
        const transition = toMs(style.transitionDuration);
        const delay = toMs(style.transitionDelay);
        const animation = style.animationName.split(',').every(name => name.trim() === 'none') ? 0 : toMs(style.animationDuration);
        result.maxTransitionMs = Math.max(result.maxTransitionMs, transition);
        result.maxDelayMs = Math.max(result.maxDelayMs, delay);
        result.maxAnimationMs = Math.max(result.maxAnimationMs, animation);
        if ((transition > 0 || delay > 0 || animation > 0) && result.moving.length < 10) {
          result.moving.push(`${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''}${pseudo ?? ''}: transition ${transition}ms delay ${delay}ms animation ${animation}ms`);
        }
      }
    }
    return result;
  });
}

export async function hasNoHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}
