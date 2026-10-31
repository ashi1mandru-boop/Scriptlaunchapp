import type { Page } from '@playwright/test';
import { test, expect, htmlSource, mockDeployment, type ApprovalApi } from './approval-fixture';

async function generate(page: Page, api: ApprovalApi) {
  const count = api.generationRequests.length;
  await page.getByTestId('button-generate').click();
  await expect(page.getByTestId('source-review')).toBeVisible();
  expect(api.generationRequests).toHaveLength(count + 1);
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
}

async function noDeployment(page: Page, api: ApprovalApi) {
  // Allow effects/network tasks caused by the preceding interaction to settle.
  await page.waitForTimeout(100);
  expect(api.deploymentRequests).toHaveLength(0);
  await expect(page.getByTestId('deployment-result')).toHaveCount(0);
}

test('generation and inspecting sources never deploy; only explicit approval sends the exact draft', async ({ page, api }) => {
  await generate(page, api);
  expect(api.generationRequests[0].headers().authorization).toBe('Bearer mock-access-1');
  expect(api.generationRequests[0].postData()).toContain('Build an equipment checkout tracker');
  await noDeployment(page, api);

  await page.getByTestId('button-toggle-source').click();
  for (const file of api.generated[0].files) {
    expect(await page.getByLabel(`Source of ${file.name}`, { exact: true }).textContent()).toBe(file.source);
  }
  await page.getByTestId('button-toggle-source').click();
  await noDeployment(page, api);
  await page.getByTestId('input-approve-sources').check();
  await expect(page.getByTestId('button-approve-deploy')).toBeEnabled();
  await noDeployment(page, api);
  api.expectedDeploymentCount = 1;
  await page.getByTestId('button-approve-deploy').click();
  await expect(page.getByTestId('deployment-result')).toBeVisible();
  expect(api.deploymentRequests).toHaveLength(1);
  expect(api.deploymentRequests[0].postDataJSON()).toEqual({ approved: true, draft: api.generated[0] });
  expect(api.deploymentRequests[0].headers().authorization).toBe('Bearer mock-access-1');
  await expect(page.getByTestId('link-deployed-app')).toHaveAttribute('href', mockDeployment.webAppUrl);
  await expect(page.getByTestId('source-review')).toHaveCount(0);
});

test('Enter and implicit form submission cannot bypass approval or regenerate an existing review', async ({ page, api }) => {
  await generate(page, api);
  await page.getByTestId('button-toggle-source').press('Enter');
  await page.getByTestId('input-approve-sources').press('Enter');
  await page.getByTestId('input-project-description').evaluate((element) => {
    (element as HTMLTextAreaElement).form!.requestSubmit();
  });
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  await noDeployment(page, api);
  expect(api.generationRequests).toHaveLength(1);

  // Even a checked checkbox must not make an implicit form submit deploy.
  await page.getByTestId('input-approve-sources').check();
  await page.getByTestId('input-approve-sources').press('Enter');
  await page.getByTestId('input-project-description').evaluate((element) => {
    (element as HTMLTextAreaElement).form!.requestSubmit();
  });
  await noDeployment(page, api);
  expect(api.generationRequests).toHaveLength(1);
});

for (const change of ['discard', 'description edit', 'reference upload', 'disconnect'] as const) {
  test(`${change} invalidates approval; the next generation needs new consent`, async ({ page, api }) => {
    await generate(page, api);
    await page.getByTestId('input-approve-sources').check();
    await expect(page.getByTestId('button-approve-deploy')).toBeEnabled();
    switch (change) {
      case 'discard':
        await page.getByTestId('button-discard-sources').click();
        break;
      case 'description edit':
        await page.getByTestId('input-project-description').fill('Build a different equipment reservation app for the team.');
        break;
      case 'reference upload':
        await page.getByTestId('input-reference-files').setInputFiles({
          name: 'requirements.txt', mimeType: 'text/plain', buffer: Buffer.from('Track checkout dates.'),
        });
        break;
      case 'disconnect':
        await page.getByTestId('button-google-authorize').click();
        await expect(page.getByTestId('button-generate')).toBeDisabled();
        await page.getByTestId('button-google-authorize').click();
        break;
    }
    await expect(page.getByTestId('source-review')).toHaveCount(0);
    await noDeployment(page, api);
    await page.getByTestId('input-project-description').fill('Build an updated equipment checkout tracker for the studio.');
    await generate(page, api);
    expect(api.generated[1].reviewToken).not.toBe(api.generated[0].reviewToken);
    await noDeployment(page, api);
  });
}

test('expiry clears consent and prevents deployment without waiting thirty real minutes', async ({ page, api }) => {
  await generate(page, api);
  await page.getByTestId('input-approve-sources').check();
  await expect(page.getByTestId('button-approve-deploy')).toBeEnabled();
  await page.clock.fastForward(30 * 60 * 1000);
  await expect(page.getByTestId('source-review')).toContainText('This draft expired');
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('input-approve-sources')).toBeDisabled();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  // Dispatching a click also exercises the handler guard, not just disabled UI.
  await page.getByTestId('button-approve-deploy').dispatchEvent('click');
  await noDeployment(page, api);
});

test('HTML is literal escaped source, not executable DOM', async ({ page, api }) => {
  await generate(page, api);
  await page.getByTestId('button-toggle-source').click();
  const source = page.getByLabel('Source of Index', { exact: true });
  expect(await source.textContent()).toBe(htmlSource);
  expect(await source.innerHTML()).toContain('&lt;script&gt;');
  await expect(source.locator('script, img, iframe')).toHaveCount(0);
  await expect(page.locator('#unsafe-source-image')).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, '__sourceExecuted'))).toBeUndefined();
  await noDeployment(page, api);
});

test('401 clears review and consent across authorization changes; another generation requires new approval', async ({ page, api }) => {
  api.deployStatuses.push(401, 200);
  await generate(page, api);
  await page.getByTestId('input-approve-sources').check();
  api.expectedDeploymentCount = 1;
  await page.getByTestId('button-approve-deploy').click();
  await expect(page.getByTestId('status-auth-message')).toContainText('Reconnect');
  await expect(page.getByTestId('source-review')).toHaveCount(0);
  await expect(page.getByTestId('button-google-authorize')).toHaveText('Continue with Google');
  await expect(page.getByTestId('deployment-result')).toHaveCount(0);
  expect(api.deploymentRequests).toHaveLength(1);

  await page.getByTestId('button-google-authorize').click();
  await page.getByTestId('input-project-description').fill('Build an updated equipment checkout tracker for the studio.');
  await generate(page, api);
  await page.getByTestId('input-approve-sources').check();
  await expect(page.getByTestId('button-approve-deploy')).toBeEnabled();
  expect(api.generationRequests).toHaveLength(2);
  expect(api.deploymentRequests).toHaveLength(1);
  api.expectedDeploymentCount = 2;
  await page.getByTestId('button-approve-deploy').click();
  await expect(page.getByTestId('deployment-result')).toBeVisible();
  expect(api.deploymentRequests).toHaveLength(2);
  expect(api.deploymentRequests[0].postDataJSON()).toEqual({ approved: true, draft: api.generated[0] });
  expect(api.deploymentRequests[1].postDataJSON()).toEqual({ approved: true, draft: api.generated[1] });
  expect(api.deploymentRequests[0].headers().authorization).toBe('Bearer mock-access-1');
  expect(api.deploymentRequests[1].headers().authorization).toBe('Bearer mock-access-2');
});

test('reload restores the secure connection and requires fresh source approval', async ({ page, api }) => {
  await generate(page, api);
  await page.getByTestId('input-approve-sources').check();
  await page.reload();
  await expect(page.getByTestId('source-review')).toBeVisible();
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  await expect(page.getByTestId('button-google-authorize')).toHaveText('Disconnect');
  await noDeployment(page, api);
});

test('refresh twice does not open another Google exchange, and disconnect survives reload', async ({ page, context, api }) => {
  expect(api.deploymentRequests).toHaveLength(0);
  let exchanges = 0;
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/apps-script/session') exchanges++; });
  const cookie = (await context.cookies()).find(cookie => cookie.name === 'scriptlaunch_google');
  expect(cookie?.httpOnly).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('scriptlaunch_google');
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(page.getByTestId('button-google-authorize')).toHaveText('Disconnect');
  }
  expect(exchanges).toBe(0);
  await page.getByTestId('button-google-authorize').click();
  await expect(page.getByTestId('button-google-authorize')).toHaveText('Continue with Google');
  await page.reload();
  await expect(page.getByTestId('button-google-authorize')).toHaveText('Continue with Google');
});
