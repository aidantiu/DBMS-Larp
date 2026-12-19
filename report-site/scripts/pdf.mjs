// Renders the full report page (/report/) of the built site to public/report.pdf (US Letter, matching the front page) with the installed Edge or Chrome.
// Run with `npm run pdf`, which builds first.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const port = 4329;
const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const executablePath = browsers.find((p) => existsSync(p));
if (!executablePath) throw new Error('No Edge or Chrome found. Add its path to scripts/pdf.mjs.');

const server = spawn(`npx astro preview --port ${port}`, { shell: true, stdio: 'ignore' });
try {
  const url = `http://localhost:${port}/report/`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(url)).ok) break; } catch {}
    if (i > 60) throw new Error('Preview server did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({ executablePath });
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  // Charts are inlined by a page script; wait until every one is in place.
  await page.waitForFunction(() => !document.querySelector('figure img[src^="/figures/"]'));
  await page.emulateMedia({ media: 'print' });
  await page.pdf({
    path: 'public/report.pdf',
    preferCSSPageSize: true,
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate:
      '<div style="width:100%;font:8pt system-ui,sans-serif;color:#5f6368;text-align:center"><span class="pageNumber"></span></div>',
  });
  await browser.close();
  copyFileSync('public/report.pdf', 'dist/report.pdf');
  console.log('Wrote public/report.pdf and dist/report.pdf');
} finally {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F']);
  else server.kill();
}
