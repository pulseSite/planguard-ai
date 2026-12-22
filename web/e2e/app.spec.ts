import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const TOKEN = process.env.PLANGUARD_DEV_TOKEN ?? '';
const shot = (page: Page, name: string) => page.screenshot({ path: `qa-screenshots/${test.info().project.name}-${name}.png` });

async function signIn(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(([t, th]) => { sessionStorage.setItem('planguard-dev-token', t); localStorage.setItem('planguard-theme', th); }, [TOKEN, theme]);
  await page.goto('/');
  await expect(page.getByText('Planning Radar')).toBeVisible({ timeout: 20_000 });
}

test('unauthenticated users see the invite-only sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'כניסה למערכת' })).toBeVisible();
  await expect(page.getByText('הכניסה למשתמשים מוזמנים בלבד.')).toBeVisible();
  await shot(page, 'login');
});

test('an invalid token is refused', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('planguard-dev-token', 'not-a-token'));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'אין הרשאת גישה' })).toBeVisible({ timeout: 20_000 });
});

for (const theme of ['dark', 'light'] as const) {
  test(`radar → plan card → evidence (${theme})`, async ({ page }, info) => {
    await signIn(page, theme);
    const mobile = info.project.name === 'mobile-390' || info.project.name === 'tablet-768';
    const first = page.getByRole('listbox', { name: 'תוצאות' }).getByRole('option').first();
    await expect(first).toBeVisible({ timeout: 20_000 });
    await shot(page, `${theme}-radar`);
    await first.click();
    const panel = page.getByRole('complementary', { name: 'כרטיס תוכנית' });
    await expect(panel.getByRole('heading', { name: 'מועד התנגדות' })).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByRole('link', { name: 'פתיחה במבא"ת' })).toHaveAttribute('href', /^https:\/\/mavat\.iplan\.gov\.il\//);
    await expect(panel.getByText(/שכבת מבנים\/כתובות עדיין לא מחוברת/)).toBeVisible();
    await expect(panel.getByRole('heading', { name: /בדיקה מול חוק התכנון והבנייה/ })).toBeVisible({ timeout: 20_000 });
    await shot(page, `${theme}-plan`);
    if (!mobile) {
      await page.waitForTimeout(1500);
      await shot(page, `${theme}-plan-map`);
    } else {
      await page.getByRole('button', { name: 'סגירת כרטיס התוכנית' }).click();
      await page.getByRole('navigation', { name: 'ניווט נייד' }).getByRole('button', { name: 'מפה' }).click();
      await page.waitForTimeout(2500);
      await shot(page, `${theme}-map`);
    }
    // No unintended horizontal scroll
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('search by plan number and open a case + export', async ({ page }) => {
  await signIn(page);
  const firstNumber = await page.getByRole('listbox', { name: 'תוצאות' }).getByRole('option').first().locator('bdi').first().textContent();
  await page.getByLabel('חיפוש לפי מספר תוכנית, שם או יישוב').fill(firstNumber!.trim());
  await expect(page.getByText('תוצאות חיפוש תוכניות')).toBeVisible();
  await page.getByRole('listbox', { name: 'תוצאות' }).getByRole('option').first().click();
  const panel = page.getByRole('complementary', { name: 'כרטיס תוכנית' });
  await panel.getByRole('button', { name: /פתיחת תיק פעולה|מעבר לתיק הפעולה/ }).click();
  await expect(page.getByRole('heading', { name: 'משימות' })).toBeVisible({ timeout: 20_000 });
  await shot(page, 'case');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /ייצוא דוח/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^planguard-.*\.html$/);
});

test('change a case status with a reason and filter the case list', async ({ page }) => {
  await signIn(page);
  await page.getByRole('listbox', { name: 'תוצאות' }).getByRole('option').first().click();
  await page.getByRole('complementary', { name: 'כרטיס תוכנית' }).getByRole('button', { name: /פתיחת תיק פעולה|מעבר לתיק הפעולה/ }).click();
  await expect(page.getByRole('heading', { name: 'סטטוס' })).toBeVisible({ timeout: 20_000 });
  const lawyer = page.getByRole('button', { name: 'הועבר לעורך דין / בעל מקצוע', exact: true });
  const target = (await lawyer.getAttribute('aria-current')) === 'true' ? 'בטיפול' : 'הועבר לעורך דין / בעל מקצוע';
  await page.getByRole('button', { name: target, exact: true }).click();
  await page.getByLabel(/הערה לשינוי|למה\?/).fill('בדיקת מערכת');
  await page.getByRole('button', { name: `העברה ל"${target}"` }).click();
  await expect(page.getByRole('button', { name: target, exact: true })).toHaveAttribute('aria-current', 'true');
  await page.getByText(/היסטוריית סטטוס/).click();
  await expect(page.getByText('בדיקת מערכת').first()).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);
  await shot(page, 'case-status');
  await page.getByRole('button', { name: '→ כל התיקים' }).click();
  await page.getByRole('button', { name: /^סגורים/ }).click();
  await page.getByRole('button', { name: /^פעילים/ }).click();
  await expect(page.locator('.card.item').first()).toBeVisible();
});

test('section 127 filter lists matching plans and the plan card explains the match', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: /^סעיף 127/ }).click();
  await expect(page.getByLabel('סוג ההתאמה')).toBeVisible();
  const first = page.getByRole('listbox', { name: 'תוצאות' }).getByRole('option').first();
  await expect(first).toContainText('סעיף 127', { timeout: 20_000 });
  await shot(page, 'section127-list');
  await first.click();
  const panel = page.getByRole('complementary', { name: 'כרטיס תוכנית' });
  const item = panel.locator('.legal-item', { hasText: 'סעיף 127' }).first();
  await expect(item).toContainText('דרוש אימות', { timeout: 20_000 });
  await item.scrollIntoViewIfNeeded();
  await shot(page, 'section127-plan');
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.maplibregl-canvas').analyze()).violations).toEqual([]);
});

test('law section filters: compensation lists approved plans, and each button filters', async ({ page }) => {
  await signIn(page);
  const list = page.getByRole('listbox', { name: 'תוצאות' });
  await page.getByRole('button', { name: /^סעיף 197/ }).click();
  await expect(list.getByRole('option').first()).toContainText('תביעת פיצויים עד', { timeout: 20_000 });
  await shot(page, 'section197-list');
  for (const n of ['122', '188']) {
    await page.getByRole('button', { name: new RegExp(`^סעיף ${n}`) }).click();
    await expect(list.getByRole('option').first()).toContainText(n === '122' ? 'סעיף 122' : /סעיף 188|סעיפים 195/, { timeout: 20_000 });
  }
  await shot(page, 'section188-list');
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.maplibregl-canvas').analyze()).violations).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('source health shows real runs', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: /סריקה/ }).first().click();
  await expect(page.getByRole('heading', { name: 'סטטוס מקורות' })).toBeVisible();
  await expect(page.getByText('מאגר התוכניות של מנהל התכנון (קווים כחולים)').first()).toBeVisible();
  await shot(page, 'sources');
});

test('command palette opens with Ctrl+K', async ({ page }) => {
  await signIn(page);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'פלטת פקודות' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('accessibility scan (axe, WCAG 2.2 AA tags) has no serious violations', async ({ page }) => {
  await signIn(page);
  await page.getByRole('listbox', { name: 'תוצאות' }).getByRole('option').first().click();
  await page.waitForTimeout(1500);
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).exclude('.maplibregl-canvas').analyze();
  const serious = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  if (serious.length) console.log(JSON.stringify(serious.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target) })), null, 1));
  expect(serious).toEqual([]);
});

test('digest and renewal complexes show their sources and pass axe', async ({ page }) => {
  await signIn(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'פלטת פקודות' }).getByLabel('חיפוש תוכנית או פקודה').fill('תקציר');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'תקציר', exact: true })).toBeVisible();
  await expect(page.getByText(/^מקורות:/)).toBeVisible();
  await shot(page, 'digest');
  const axe = async () => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(await axe()).toEqual([]);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'פלטת פקודות' }).getByLabel('חיפוש תוכנית או פקודה').fill('התחדשות');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'מתחמי התחדשות עירונית מוכרזים' })).toBeVisible();
  await expect(page.getByRole('link', { name: /משרד הבינוי והשיכון/ })).toHaveAttribute('href', /^https:\/\/data\.gov\.il\//);
  await shot(page, 'renewal');
  expect(await axe()).toEqual([]);
});
