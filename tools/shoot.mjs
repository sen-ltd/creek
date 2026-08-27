// Headless check + screenshot. Drives the cached Chrome-for-Testing through
// playwright-core (there is no global playwright CLI on this machine).
//
//   node tools/shoot.mjs <url> <out.png>

import { chromium } from '/Users/me-mbp/Code/sen/portfolio/repos/slitherlink/node_modules/playwright-core/index.mjs';

const url = process.argv[2];
const out = process.argv[3];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(url, { waitUntil: 'networkidle' });

const cellCount = await page.locator('.cell').count();
const knots = await page.locator('.knot').count();
console.log(`cells=${cellCount} corner numbers=${knots}`);

// Solving must reach the win state with every cell filled and nothing red.
await page.selectOption('#size', '8');
await page.click('#solve');
await page.waitForTimeout(200);
const status = await page.locator('#status').textContent();
const bad = await page.locator('.bad').count();
const solved = await page.locator('#board.solved').count();
console.log(`after solve: status="${status}" bad=${bad} solvedClass=${solved}`);

// Hints must move the board forward, one proved cell at a time.
await page.reload({ waitUntil: 'networkidle' });
await page.selectOption('#size', '8');
await page.selectOption('#rules', 'probe');
let proved = 0;
for (let i = 0; i < 300; i++) {
  await page.click('#hint');
  const s = await page.locator('#status').textContent();
  if (s.includes('Nothing')) break;
  if (s.includes('proves')) proved++;
  if (s.includes('Solved')) break;
}
console.log(`hints that proved a cell: ${proved}`);
console.log(`after hinting: ${await page.locator('#status').textContent()}`);

// Shoot a board part-way through, not the answer.
await page.reload({ waitUntil: 'networkidle' });
await page.selectOption('#size', '8');
await page.selectOption('#rules', 'probe');
const stop = Math.max(1, proved - 16);
for (let i = 0; i < stop; i++) {
  await page.click('#hint');
  const s = await page.locator('#status').textContent();
  if (s.includes('Nothing') || s.includes('Solved')) break;
}
await page.waitForTimeout(150);
console.log(`shot status: ${await page.locator('#status').textContent()}`);

if (out) {
  await page.screenshot({ path: out });
  console.log(`wrote ${out}`);
}

console.log(errors.length === 0 ? 'JS errors: none' : `JS ERRORS:\n${errors.join('\n')}`);
await browser.close();
const ok = errors.length === 0 && bad === 0 && solved === 1 && proved > 5;
process.exit(ok ? 0 : 1);
