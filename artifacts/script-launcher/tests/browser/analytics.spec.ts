import { test, expect } from './approval-fixture';

test.use({ timezoneId: 'Asia/Kolkata' });

test('today defaults, inclusive auto-refresh, zero days, invalid ranges and storage errors', async ({ page, api }) => {
  expect(api.deploymentRequests).toHaveLength(0);
  const requests: { startDate: string; endDate: string; timeZone: string }[] = [];
  let fail = false;
  await page.route('**/api/projects/analytics?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const startDate = params.get('startDate')!, endDate = params.get('endDate')!, timeZone = params.get('timeZone')!;
    requests.push({ startDate, endDate, timeZone });
    if (fail) return route.fulfill({ status: 503, json: { error: 'Atlas storage is unavailable.' } });
    const daily = [];
    for (let date = Date.parse(startDate); date <= Date.parse(endDate); date += 86_400_000) {
      const day = new Date(date).toISOString().slice(0, 10);
      daily.push({ date: day, count: day === '2026-10-08' ? 2 : day === '2026-10-10' ? 3 : 0 });
    }
    return route.fulfill({ json: { startDate, endDate, timeZone, totalCreations: daily.reduce((sum, day) => sum + day.count, 0), daily } });
  });
  const from = page.getByTestId('analytics-from-date'), to = page.getByTestId('analytics-to-date');
  await expect(from).toHaveValue('2026-10-10');
  await expect(to).toHaveValue('2026-10-10');
  await from.fill('2026-10-08');
  await expect(page.getByTestId('analytics-total')).toHaveText('5');
  await expect(page.getByTestId('analytics-chart')).toBeVisible();
  expect(requests.at(-1)).toMatchObject({ startDate: '2026-10-08', endDate: '2026-10-10' });
  expect(['Asia/Calcutta', 'Asia/Kolkata']).toContain(requests.at(-1)!.timeZone);
  await to.fill('2026-10-09');
  await expect(page.getByTestId('analytics-total')).toHaveText('2');
  const count = requests.length;
  await from.fill('2026-10-11');
  await expect(page.getByTestId('panel-project-analytics')).toContainText('From Date must be on or before To Date.');
  await expect(page.getByTestId('analytics-chart')).toHaveCount(0);
  expect(requests).toHaveLength(count);
  await from.fill('2026-10-09');
  await expect(page.getByTestId('analytics-total')).toHaveText('0');
  await expect(page.getByTestId('analytics-chart')).toBeVisible();
  fail = true;
  await from.fill('2026-10-07');
  await expect(page.getByTestId('analytics-error')).toContainText('Atlas storage is unavailable');
  await expect(page.getByTestId('analytics-chart')).toHaveCount(0);
  fail = false;
  await page.getByTestId('button-retry-analytics').click();
  await expect(page.getByTestId('analytics-total')).toHaveText('2');
  await expect(page.getByTestId('analytics-today')).toContainText('Daily target: 50');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('daily target shows 5 of 50 and 45 remaining independently of filters, with no daily creation block', async ({ page, api }) => {
  expect(api.deploymentRequests).toHaveLength(0);
  let todayCreated = 5;
  let unavailable = false;
  await page.route('**/api/projects/analytics?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const startDate = params.get('startDate')!, endDate = params.get('endDate')!, timeZone = params.get('timeZone')!;
    if (unavailable && startDate === endDate && startDate === '2026-10-10') {
      return route.fulfill({ status: 503, json: { error: 'Today’s counts could not be loaded.' } });
    }
    const count = startDate === endDate ? todayCreated : 7;
    return route.fulfill({ json: { startDate, endDate, timeZone, totalCreations: count, daily: [{ date: startDate, count }] } });
  });
  await page.reload();
  await page.getByTestId('button-google-authorize').click();
  const created = page.getByTestId('analytics-today-created'), remaining = page.getByTestId('analytics-today-remaining');
  await expect(created).toHaveText('5');
  await expect(remaining).toHaveText('45');
  await expect(page.getByTestId('analytics-daily-progress')).toHaveText('5 of 50 projects created today');
  await expect(page.getByRole('progressbar', { name: 'Daily project target' })).toHaveAttribute('aria-valuenow', '5');

  await page.getByTestId('analytics-from-date').fill('2026-10-08');
  await expect(page.getByTestId('analytics-total')).toHaveText('7');
  await expect(created).toHaveText('5');
  await expect(remaining).toHaveText('45');
  await page.getByTestId('analytics-to-date').fill('2026-10-07');
  await expect(page.getByTestId('analytics-error')).toContainText('From Date must be');
  await expect(created).toHaveText('5');

  todayCreated = 0;
  await page.clock.runFor(60_001);
  await expect(created).toHaveText('0');
  await expect(remaining).toHaveText('50');
  todayCreated = 51;
  await page.clock.runFor(60_001);
  await expect(created).toHaveText('51');
  await expect(remaining).toHaveText('0');
  await expect(page.getByTestId('analytics-today')).toContainText('Daily target reached. You can still create more projects.');
  await page.getByTestId('input-project-description').fill('Create a small example inventory project.');
  await expect(page.getByTestId('button-generate')).toBeEnabled();

  unavailable = true;
  await page.clock.runFor(60_001);
  await expect(page.getByTestId('analytics-today-error')).toContainText('Today’s counts could not be loaded');
  await expect(created).toHaveCount(0);
  unavailable = false;
  todayCreated = 6;
  await page.getByTestId('button-retry-today').click();
  await expect(created).toHaveText('6');
  await expect(remaining).toHaveText('44');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByTestId('button-google-authorize').click();
  await expect(created).toHaveCount(0);
  await expect(remaining).toHaveCount(0);
});
