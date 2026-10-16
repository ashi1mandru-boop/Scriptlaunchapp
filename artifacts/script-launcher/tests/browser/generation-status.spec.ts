import { test, expect, fixedNow } from './approval-fixture';

test('long generation has live status, safe internal refresh, and an explicit completion notification', async ({ page, api }) => {
  api.holdJobs = true;
  const description = 'Build the complete sales tracker. '.repeat(1500);
  await page.getByTestId('input-project-description').fill(description);
  await page.getByTestId('button-generate').click();
  const status = page.getByTestId('panel-generation-status');
  await expect(status).toContainText('in progress');
  await expect(status).toContainText('Writing file 2 of 5');
  await expect(page.getByTestId('button-generate')).toBeDisabled();
  await expect(page.getByTestId('button-new-project')).toBeDisabled();
  await expect(page.getByTestId('status-deploy-error')).toHaveCount(0);
  const refresh = page.getByTestId('button-refresh-projects');
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect(page.getByTestId('status-google-connection')).toHaveText('Google account connected');
  await expect(page.getByTestId('input-project-description')).toHaveValue(description);
  expect(api.generationRequests).toHaveLength(1);
  expect(api.generationRequests[0].headers().authorization).toBe('Bearer mock-access-1');

  api.job = { ...api.job!, stage: 'help', message: 'Verifying screenshot-guided help.' };
  await page.clock.runFor(3000);
  await expect(status).toContainText('Verifying screenshot-guided help');
  api.job = { ...api.job!, state: 'completed', stage: 'completed', message: 'Your project is complete and ready for review.',
    finishedAt: new Date(fixedNow.getTime() + 6000).toISOString() };
  await page.clock.runFor(3000);
  await expect(status).toContainText('Draft ready for review');
  await expect(page.getByTestId('source-review')).toBeVisible();
  await expect(page.getByText('Your project is ready for review', { exact: true })).toBeVisible();
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  expect(api.generationRequests).toHaveLength(1);
  expect(api.deploymentRequests).toHaveLength(0);
});

test('a dropped start response reconnects to the existing job without a second generation or a false failure', async ({ page, api }) => {
  api.holdJobs = true;
  api.dropStartResponse = true;
  await page.getByTestId('button-generate').click();
  await expect.poll(() => api.generationRequests.length).toBe(1);
  await page.clock.runFor(3000);
  await expect(page.getByTestId('panel-generation-status')).toContainText('in progress');
  await expect(page.getByTestId('status-deploy-error')).toHaveCount(0);
  api.job = { ...api.job!, state: 'completed', stage: 'completed', message: 'Your project is ready.' };
  await page.clock.runFor(3000);
  await expect(page.getByTestId('source-review')).toBeVisible();
  expect(api.generationRequests).toHaveLength(1);
});

test('refresh recovers a genuine final failure and unlocks retry without saying it is still generating', async ({ page, api }) => {
  api.holdJobs = true;
  await page.getByTestId('button-generate').click();
  await expect(page.getByTestId('panel-generation-status')).toContainText('in progress');
  api.job = { ...api.job!, state: 'failed', stage: 'failed', errorStatus: 504,
    message: 'This generation exceeded its time limit before saving. Your brief is unchanged. You can try again.' };
  await page.getByTestId('button-refresh-projects').click();
  await expect(page.getByTestId('panel-generation-status')).toContainText('exceeded its time limit');
  await expect(page.getByTestId('button-generate')).toBeEnabled();
  await expect(page.getByTestId('button-new-project')).toBeEnabled();
  await expect(page.getByTestId('status-google-connection')).toHaveText('Google account connected');
  expect(api.generationRequests).toHaveLength(1);
});
