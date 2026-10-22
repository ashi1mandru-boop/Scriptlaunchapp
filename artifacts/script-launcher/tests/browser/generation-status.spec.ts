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

test('live build shows real partial HTML with interactive sandbox controls, then hands off to review', async ({ page, api }) => {
  api.holdJobs = true;
  await page.getByTestId('button-generate').click();
  await expect(page.getByTestId('status-live-build')).toBeVisible();
  await expect(page.getByTestId('status-live-waiting')).toBeVisible();
  await expect(page.getByTestId('status-preview-empty')).toHaveCount(0);

  api.job = { ...api.job!, preview: { title: 'Live task tracker', completedFiles: 2, totalFiles: 4,
    files: [
      { name: 'Code', type: 'SERVER_JS', source: 'function doGet(){}' },
      { name: 'Index', type: 'HTML', source: '<!doctype html><html><body><h1>Actual task tracker</h1><button id="toggle" onclick="document.getElementById(\'details\').hidden=false">Show details</button><p id="details" hidden>UI-only interaction works</p></body></html>' },
    ] } };
  await page.clock.runFor(3000);
  await expect(page.getByTestId('text-live-files')).toHaveText('2 of 4 files written');
  const preview = page.frameLocator('[data-testid="iframe-app-preview"]');
  await expect(preview.getByRole('heading', { name: 'Actual task tracker' })).toBeVisible();
  await preview.getByRole('button', { name: 'Show details' }).click();
  await expect(preview.getByText('UI-only interaction works')).toBeVisible();
  await expect(page.getByTestId('source-review')).toHaveCount(0);
  await expect(page.getByTestId('text-live-preview-notice')).toContainText('not yet validated');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('status-live-build')).toBeVisible();
  await page.getByTestId('panel-app-preview').screenshot({ path: '../../generated-artifacts/live-preview-mobile.jpg' });
  api.job = { ...api.job!, state: 'completed', stage: 'completed', message: 'Ready for source review.' };
  await page.clock.runFor(3000);
  await expect(page.getByTestId('status-live-build')).toHaveCount(0);
  await expect(page.getByTestId('source-review')).toBeVisible();
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  expect(api.generationRequests).toHaveLength(1);
  expect(api.deploymentRequests).toHaveLength(0);
});

test('failed generation retains a clearly labelled partial preview without source approval', async ({ page, api }) => {
  api.holdJobs = true;
  await page.getByTestId('button-generate').click();
  api.job = { ...api.job!, state: 'failed', stage: 'failed', message: 'Gemini is temporarily busy.',
    preview: { title: 'Unfinished tracker', completedFiles: 2, totalFiles: 4,
      files: [{ name: 'Index', type: 'HTML', source: '<h1>Unfinished tracker</h1>' }] } };
  await page.getByTestId('button-refresh-projects').click();
  await expect(page.getByTestId('text-live-stage')).toHaveText('Build failed');
  await expect(page.getByTestId('text-live-preview-notice')).toContainText('not a draft');
  await expect(page.frameLocator('[data-testid="iframe-app-preview"]').getByRole('heading', { name: 'Unfinished tracker' })).toBeVisible();
  await expect(page.getByTestId('source-review')).toHaveCount(0);
  await expect(page.getByTestId('button-generate')).toBeEnabled();
  expect(api.deploymentRequests).toHaveLength(0);
});
