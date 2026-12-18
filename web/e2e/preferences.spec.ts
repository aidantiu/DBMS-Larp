import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  channelHeading, closeSettingsWithEscape, computedColor, computedFontSize, connect, contrast, cssMotion, currentUser, fakerId,
  hasNoHorizontalOverflow, isMatchPost, luminance, openSettingsSection, parseColor, prepareTopTenMatch, profileMmr,
  profileSettingsButton, settingsDialog, settingsHeading, settingsSection, type MatchResponse,
} from './support';

const THEMES = ['Light', 'Dark', 'Night', 'Onyx'] as const;
type ThemeName = typeof THEMES[number];

function themeRadio(settings: Locator, theme: ThemeName) {
  return settings.getByRole('radio', { name: new RegExp(`^${theme}\\b`) });
}

/**
 * One palette per theme: every surface sits on the same side of the light/dark divide, every text tone
 * stays readable on every surface, and muted text keeps WCAG AA contrast on the main surface.
 */
async function expectCoherentPalette(label: string, light: boolean, surfaces: Record<string, Locator>, texts: Record<string, Locator>, muted: Locator, mainSurface: string) {
  const surfaceColors = Object.fromEntries(await Promise.all(Object.entries(surfaces).map(async ([name, locator]) => [name, parseColor(await computedColor(locator, 'backgroundColor'))] as const)));
  const textColors = Object.fromEntries(await Promise.all(Object.entries(texts).map(async ([name, locator]) => [name, parseColor(await computedColor(locator, 'color'))] as const)));
  for (const [name, color] of Object.entries(surfaceColors)) {
    expect(color.a, `${label}: ${name} surface is opaque`).toBe(1);
    if (light) expect(luminance(color), `${label}: ${name} surface is light`).toBeGreaterThan(0.6);
    else expect(luminance(color), `${label}: ${name} surface is dark`).toBeLessThan(0.06);
    for (const [textName, text] of Object.entries(textColors)) {
      expect(contrast(text, color), `${label}: ${textName} text on ${name}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  for (const [name, color] of Object.entries(textColors)) {
    if (light) expect(luminance(color), `${label}: ${name} text is dark ink`).toBeLessThan(0.1);
    else expect(luminance(color), `${label}: ${name} text is light ink`).toBeGreaterThan(0.6);
  }
  const mutedColor = parseColor(await computedColor(muted, 'color'));
  expect(contrast(mutedColor, surfaceColors[mainSurface]), `${label}: muted text on ${mainSurface}`).toBeGreaterThanOrEqual(4.5);
}

function workspaceSurfaces(page: Page) {
  const feed = page.getByRole('region', { name: 'Messages in #general', exact: true });
  return {
    surfaces: {
      rail: page.getByRole('navigation', { name: 'Servers', exact: true }),
      channels: page.getByRole('complementary', { name: 'Server navigation', exact: true }),
      profile: currentUser(page),
      chat: page.getByRole('main'),
      composer: page.getByRole('textbox', { name: 'Message #general', exact: true }).locator('..'),
      leaderboard: page.getByRole('complementary', { name: /^Leaderboard/ }),
    },
    texts: {
      channel: channelHeading(page),
      author: feed.locator('[data-message-header] strong').first(),
      message: feed.locator('[data-message-content]').first(),
    },
    muted: feed.locator('[data-message-header] time').first(),
  };
}

/** With movement off, Start match posts straight away: no 16-step preview, no Skip preview, no running tweens. */
async function expectMatchWithoutPreview(page: Page) {
  const before = await profileMmr(page);
  const dialog = await prepareTopTenMatch(page);
  const posted = page.waitForResponse(isMatchPost);
  const clickedAt = Date.now();
  await dialog.getByRole('button', { name: 'Start match', exact: true }).click();
  const response = await posted;
  // The animated preview alone takes 16 × 240 ms before it may send.
  expect(Date.now() - clickedAt, 'no cosmetic preview delayed the request').toBeLessThan(2_000);
  await expect(dialog.getByRole('status').filter({ hasText: 'Match committed' })).toBeVisible();
  // Read-only probe of Web Animations, which includes motion's engine: nothing may still be tweening.
  const tweening = await page.evaluate(() => document.getAnimations()
    .filter(animation => animation.playState === 'running')
    .map(animation => Number(animation.effect?.getComputedTiming().duration ?? 0))
    .filter(duration => duration > 0));
  expect(tweening).toEqual([]);
  await expect(dialog.getByRole('progressbar', { name: 'Preview progress' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Skip preview' })).toHaveCount(0);
  const mine = (await response.json() as MatchResponse).players.find(row => row.user_id === fakerId);
  if (!mine) throw new Error('Faker is missing from the committed lineup');
  expect(mine.mmr_before).toBe(before);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(currentUser(page)).toContainText(`${mine.mmr_after} MMR`);
}

async function expectInsideViewport(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  const width = page.viewportSize()!.width;
  expect(box, 'element is rendered').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
}

test('every named theme gives the workspace and settings one coherent, readable palette that survives a reload', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const workspace = workspaceSurfaces(page);
  await expect(workspace.texts.message).toBeVisible();
  const { channels, chat, leaderboard } = workspace.surfaces;
  await expect(leaderboard).toBeVisible();
  await expect(async () => {
    const [sidebarBox, chatBox, boardBox] = await Promise.all([channels, chat, leaderboard].map(surface => surface.boundingBox()));
    expect(chatBox!.x).toBe(sidebarBox!.x + sidebarBox!.width);
    expect(boardBox!.x).toBe(chatBox!.x + chatBox!.width);
    // Sidebar and chat share one container under the title bar and reach the bottom of the window.
    expect(chatBox!.y).toBe(sidebarBox!.y);
    expect(chatBox!.y + chatBox!.height).toBe(page.viewportSize()!.height);
  }).toPass({ timeout: 3_000 });
  const chatSurface = {} as Record<ThemeName, string>;

  for (const theme of THEMES) {
    const settings = await openSettingsSection(page, 'Appearance');
    // The radio is visually replaced by its preview card; pick the theme the way a user does, by its name.
    await settings.getByText(theme, { exact: true }).click();
    await expect(themeRadio(settings, theme)).toBeChecked();
    await expect(async () => expectCoherentPalette(`${theme} settings`, theme === 'Light', {
      dialog: settings,
      sections: settings.getByRole('navigation', { name: 'Settings sections', exact: true }).locator('..'),
    }, {
      heading: settingsHeading(settings, 'Appearance'),
      option: settings.getByText(theme, { exact: true }),
    }, settings.getByText('Make yourself at home.', { exact: true }), 'dialog')).toPass({ timeout: 3_000 });
    await closeSettingsWithEscape(page);

    await expect(async () => expectCoherentPalette(`${theme} workspace`, theme === 'Light', workspace.surfaces, workspace.texts, workspace.muted, 'chat'))
      .toPass({ timeout: 3_000 });
    chatSurface[theme] = await computedColor(workspace.surfaces.chat, 'backgroundColor');
  }

  expect(new Set(Object.values(chatSurface)).size, 'each theme has its own surface').toBe(THEMES.length);
  const depth = (theme: ThemeName) => luminance(parseColor(chatSurface[theme]));
  expect(depth('Onyx'), 'Onyx is the near-black preset').toBeLessThan(depth('Night'));
  expect(depth('Night'), 'Night is deeper than Dark').toBeLessThan(depth('Dark'));
  expect(depth('Dark')).toBeLessThan(depth('Light'));

  await page.reload();
  await page.getByRole('button', { name: 'Use Faker fixture', exact: true }).click();
  await expect(channelHeading(page)).toBeVisible();
  expect(await computedColor(workspace.surfaces.chat, 'backgroundColor')).toBe(chatSurface.Onyx);
  const settings = await openSettingsSection(page, 'Appearance');
  await expect(themeRadio(settings, 'Onyx')).toBeChecked();
});

test('the chat font size slider is keyboard operable, resizes only message text and persists', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  // Radix hides the workspace from the accessibility tree while settings are open; it is still rendered.
  const feed = page.getByRole('region', { name: 'Messages in #general', exact: true, includeHidden: true });
  const message = feed.locator('[data-message-content]').first();
  const author = feed.locator('[data-message-header] strong').first();
  await expect(message).toBeVisible();
  expect(await computedFontSize(message)).toBe('16px');
  const authorSize = await computedFontSize(author);

  const settings = await openSettingsSection(page, 'Appearance');
  const slider = settings.getByRole('slider', { name: 'Chat font size', exact: true });
  const preview = settings.getByText('Ready for another match?', { exact: true });
  await expect(slider).toHaveValue('16');
  await slider.focus();
  for (const [key, size] of [['ArrowLeft', 14], ['ArrowRight', 16], ['ArrowRight', 18]] as const) {
    await page.keyboard.press(key);
    await expect(slider).toHaveValue(String(size));
    await expect(settings.locator('output')).toHaveText(`${size}px`);
    await expect.poll(() => computedFontSize(preview)).toBe(`${size}px`);
    await expect.poll(() => computedFontSize(message)).toBe(`${size}px`);
    expect(await computedFontSize(author), 'author names keep their size').toBe(authorSize);
  }
  await closeSettingsWithEscape(page);

  await page.reload();
  await page.getByRole('button', { name: 'Use Faker fixture', exact: true }).click();
  await expect(message).toBeVisible();
  expect(await computedFontSize(message)).toBe('18px');
  await openSettingsSection(page, 'Appearance');
  await expect(slider).toHaveValue('18');
});

test('settings open from the profile gear and Ctrl+Shift+D, keep keyboard focus inside and close with Escape', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const settings = settingsDialog(page);
  const focusInside = () => settings.evaluate(element => element.contains(document.activeElement));

  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settingsHeading(settings, 'DBMS controls')).toBeVisible();
  await expect(settingsSection(settings, 'DBMS controls')).toHaveAttribute('aria-current', 'page');
  await expect.poll(focusInside).toBe(true);
  for (const key of [...Array<string>(12).fill('Tab'), ...Array<string>(12).fill('Shift+Tab')]) {
    await page.keyboard.press(key);
    expect(await focusInside(), `focus stays in settings after ${key}`).toBe(true);
  }
  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settings).toHaveCount(0);

  const gear = profileSettingsButton(page);
  await gear.click();
  await expect(settingsHeading(settings, 'Account')).toBeVisible();
  await expect(settingsSection(settings, 'Account')).toHaveAttribute('aria-current', 'page');
  await settingsSection(settings, 'Connection').focus();
  await page.keyboard.press('Enter');
  await expect(settingsHeading(settings, 'Connection')).toBeVisible();
  // The local fixtures say so plainly and never claim a gateway or VPC connection.
  await expect(settings.getByRole('status')).toHaveText('Local demo');
  await expect(settings).toContainText('Not connected to a VPC.');
  await expect(settings).not.toContainText('Gateway online');

  // While open on another section the shortcut switches to DBMS controls instead of closing.
  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settingsHeading(settings, 'DBMS controls')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(gear).toBeFocused();

  await gear.click();
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toHaveCount(0);
  await expect(gear).toBeFocused();
  await expect(currentUser(page)).toContainText('Local demo');
});

test('closing settings or the match dialog returns keyboard focus to where it was opened', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const settings = settingsDialog(page);

  // Shortcut pressed while typing: Escape puts focus back in the composer with the draft intact.
  const composer = page.getByRole('textbox', { name: 'Message #general', exact: true });
  await composer.fill('Half-written draft');
  await composer.focus();
  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settingsHeading(settings, 'DBMS controls')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue('Half-written draft');

  // Shortcut toggled closed from the composer.
  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settingsHeading(settings, 'DBMS controls')).toBeVisible();
  await page.keyboard.press('Control+Shift+KeyD');
  await expect(settings).toHaveCount(0);
  await expect(composer).toBeFocused();

  // Profile gear opened with the keyboard, closed with the close button.
  const gear = profileSettingsButton(page);
  await gear.focus();
  await page.keyboard.press('Enter');
  await expect(settingsHeading(settings, 'Account')).toBeVisible();
  await settings.getByRole('button', { name: 'Close settings', exact: true }).click();
  await expect(settings).toHaveCount(0);
  await expect(gear).toBeFocused();

  // The shared match modal has no Radix trigger either; Escape must still land on Play match.
  const play = page.getByRole('button', { name: 'Play match', exact: true });
  await play.focus();
  await page.keyboard.press('Enter');
  const match = page.getByRole('dialog', { name: 'Play match', exact: true });
  await expect(match).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(match).toHaveCount(0);
  await expect(play).toBeFocused();
});

test('reduced motion requested after the page loaded takes effect live and lifts again', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  expect((await cssMotion(page)).maxTransitionMs, 'motion starts enabled').toBeGreaterThan(0);
  const posts: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/matches' && request.method() === 'POST') posts.push(request.url()); });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(async () => (await cssMotion(page)).moving).toEqual([]);
  const settings = await openSettingsSection(page, 'Accessibility');
  const toggle = settings.getByRole('switch', { name: 'Enable animations', exact: true });
  const notice = settings.getByText(/Your system requests reduced motion/);
  await expect(toggle).toBeChecked();
  await expect(notice).toBeVisible();
  await closeSettingsWithEscape(page);
  await expectMatchWithoutPreview(page);
  expect(posts).toHaveLength(1);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(async () => (await cssMotion(page)).maxTransitionMs).toBeGreaterThan(0);
  await openSettingsSection(page, 'Accessibility');
  await expect(toggle).toBeChecked();
  await expect(notice).toHaveCount(0);
  await closeSettingsWithEscape(page);

  // The cosmetic preview is back, and cancelling it sends nothing.
  const dialog = await prepareTopTenMatch(page);
  await dialog.getByRole('button', { name: 'Start match', exact: true }).click();
  const progress = dialog.getByRole('progressbar', { name: 'Preview progress', exact: true });
  await expect(progress).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(progress).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Start match', exact: true })).toBeVisible();
  expect(posts, 'a cancelled preview never posts').toHaveLength(1);
});

test('turning animations off persists, zeroes every transition and starts matches without the preview', async ({ page }) => {
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const on = await cssMotion(page);
  expect(on.maxTransitionMs, 'the workspace animates when enabled').toBeGreaterThan(0);
  expect(on.maxTransitionMs, 'no transition is longer than 200 ms').toBeLessThanOrEqual(200);
  expect(on.maxDelayMs).toBeLessThanOrEqual(200);
  expect(on.maxAnimationMs).toBeLessThanOrEqual(200);

  const settings = await openSettingsSection(page, 'Accessibility');
  const toggle = settings.getByRole('switch', { name: 'Enable animations', exact: true });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  await closeSettingsWithEscape(page);

  await page.reload();
  await page.getByRole('button', { name: 'Use Faker fixture', exact: true }).click();
  await expect(channelHeading(page)).toBeVisible();
  await openSettingsSection(page, 'Accessibility');
  await expect(toggle).not.toBeChecked();
  await closeSettingsWithEscape(page);

  const off = await cssMotion(page);
  expect(off.elements).toBeGreaterThan(0);
  expect(off.moving).toEqual([]);
  await expectMatchWithoutPreview(page);
});

test.describe('when the operating system requests reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('reduced motion overrides the enabled preference: nothing moves and matches skip the preview', async ({ page }) => {
    await connect(page);
    await expect(channelHeading(page)).toBeVisible();
    const settings = await openSettingsSection(page, 'Accessibility');
    await expect(settings.getByRole('switch', { name: 'Enable animations', exact: true })).toBeChecked();
    await expect(settings.getByText(/Your system requests reduced motion/)).toBeVisible();
    await closeSettingsWithEscape(page);

    const motion = await cssMotion(page);
    expect(motion.elements).toBeGreaterThan(0);
    expect(motion.moving).toEqual([]);
    await expectMatchWithoutPreview(page);
  });
});

test('on mobile the navigation panel opens the profile gear and settings fit the small screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await connect(page);
  await expect(channelHeading(page)).toBeVisible();
  const openNav = page.getByRole('button', { name: 'Open servers and channels', exact: true });
  const closeNav = page.getByRole('button', { name: 'Close servers and channels', exact: true });
  const gear = profileSettingsButton(page);
  await expect(gear).toBeHidden();

  await openNav.click();
  await expect(openNav).toHaveAttribute('aria-expanded', 'true');
  await expect(closeNav).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(closeNav).toBeHidden();
  await expect(openNav).toHaveAttribute('aria-expanded', 'false');
  await expect(openNav).toBeFocused();

  await openNav.click();
  await gear.click();
  const settings = settingsDialog(page);
  await expect(settingsHeading(settings, 'Account')).toBeVisible();
  const body = settings.locator('[data-settings-body]');
  await expectInsideViewport(page, settings);
  await expectInsideViewport(page, settings.getByRole('button', { name: 'Close settings', exact: true }));
  await expectInsideViewport(page, settings.getByRole('button', { name: 'Change player', exact: true }));
  expect(await body.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  await settingsSection(settings, 'Appearance').click();
  await expect(settingsHeading(settings, 'Appearance')).toBeVisible();
  for (const theme of THEMES) await expectInsideViewport(page, themeRadio(settings, theme));
  await expectInsideViewport(page, settings.getByRole('slider', { name: 'Chat font size', exact: true }));
  expect(await body.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await hasNoHorizontalOverflow(page)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(gear).toBeFocused();
  await expect(closeNav).toBeVisible();
  await closeNav.click();
  await expect(closeNav).toBeHidden();
  expect(await hasNoHorizontalOverflow(page)).toBe(true);
});
