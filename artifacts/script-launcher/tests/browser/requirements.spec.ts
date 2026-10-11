import { test, expect, multipartField } from './approval-fixture';

test('optional preparation sends no generation, preserves input and references, and confirms exact edits', async ({ page, api }) => {
  const original = '  Admin/member studio checkout. Maximum loan 14 days. Require return dates.  ';
  const edited = '  Admin/member studio checkout. Maximum loan 7 days. Require return dates.  ';
  await page.getByTestId('input-project-description').fill(original);
  await page.getByTestId('input-reference-files').setInputFiles({ name: 'requirements.txt', mimeType: 'text/plain', buffer: Buffer.from('Stock: Camera,2') });
  await page.getByTestId('button-prepare-requirements').click();
  await expect(page.getByTestId('requirements-review')).toBeVisible();
  expect(api.generationRequests).toHaveLength(0);
  expect(api.deploymentRequests).toHaveLength(0);
  expect(multipartField(api.preparationRequests[0], 'description')).toBe(original);
  expect(api.preparationRequests[0].postData()).toContain('Stock: Camera,2');
  await page.getByTestId('button-toggle-original').click();
  await expect(page.getByTestId('text-original-description')).toHaveText(original);
  await page.getByTestId('input-confirmed-description').fill(edited);
  await expect(page.getByTestId('status-requirements-budget')).toContainText((4000 + Buffer.byteLength(edited)).toLocaleString());
  await page.getByTestId('button-confirm-requirements').click();
  await expect(page.getByTestId('source-review')).toBeVisible();
  expect(api.generationRequests).toHaveLength(1);
  const request = api.generationRequests[0];
  expect(multipartField(request, 'description')).toBe(original);
  expect(multipartField(request, 'confirmedDescription')).toBe(edited);
  expect(multipartField(request, 'preparationToken')).toBe(api.preparations[0].preparationToken);
  expect(request.postData()).not.toContain('filename=');
  await expect(page.getByTestId('input-project-description')).toHaveValue(original);
  await expect(page.getByTestId('file-reference-0')).toBeVisible();
  await page.getByTestId('input-processing-review').locator('summary').first().click();
  await expect(page.getByTestId('input-processing-review')).toContainText(edited.trim());
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
});

test('budget and blank edits block both confirmation and implicit form submission', async ({ page, api }) => {
  await page.getByTestId('button-prepare-requirements').click();
  await expect(page.getByTestId('requirements-review')).toBeVisible();
  for (const value of ['', '       ', '🙂'.repeat(5001)]) {
    await page.getByTestId('input-confirmed-description').fill(value);
    await expect(page.getByTestId('button-confirm-requirements')).toBeDisabled();
    await page.getByTestId('input-project-description').evaluate((el) => (el as HTMLTextAreaElement).form!.requestSubmit());
    expect(api.generationRequests).toHaveLength(0);
  }
  await page.getByTestId('input-confirmed-description').fill('x'.repeat(20000));
  await expect(page.getByTestId('button-confirm-requirements')).toBeEnabled();
  await page.getByTestId('input-confirmed-description').fill('x'.repeat(20001));
  await expect(page.getByTestId('button-confirm-requirements')).toBeDisabled();
  await expect(page.getByTestId('status-requirements-budget')).toContainText('Over budget by 1');
});

test('failed preparation and failed generation retain the brief and edits for retry', async ({ page, api }) => {
  api.prepareStatuses.push(502);
  await page.getByTestId('button-prepare-requirements').click();
  await expect(page.getByTestId('status-deploy-error')).toContainText('Preparation unavailable');
  await expect(page.getByTestId('input-project-description')).toHaveValue('Build an equipment checkout tracker for our studio.');
  await page.getByTestId('button-prepare-requirements').click();
  await expect(page.getByTestId('requirements-review')).toBeVisible();
  const edited = 'Equipment checkout with required return dates and maximum loan 7 days.';
  await page.getByTestId('input-confirmed-description').fill(edited);
  api.generateStatuses.push(502);
  await page.getByTestId('button-confirm-requirements').click();
  await expect(page.getByTestId('status-deploy-error')).toContainText('Generation unavailable');
  await expect(page.getByTestId('input-confirmed-description')).toHaveValue(edited);
  await expect(page.getByTestId('button-confirm-requirements')).toBeEnabled();
});

test('preparation expiry prevents generation and going back retains original input and files', async ({ page, api }) => {
  await page.getByTestId('input-reference-files').setInputFiles({ name: 'requirements.txt', mimeType: 'text/plain', buffer: Buffer.from('Stock: Camera,2') });
  await page.getByTestId('button-prepare-requirements').click();
  await expect(page.getByTestId('requirements-review')).toBeVisible();
  await page.clock.fastForward(30 * 60 * 1000);
  await expect(page.getByTestId('requirements-review')).toContainText('Prepared requirements expired');
  await expect(page.getByTestId('button-confirm-requirements')).toBeDisabled();
  await page.getByTestId('button-confirm-requirements').dispatchEvent('click');
  expect(api.generationRequests).toHaveLength(0);
  await page.getByTestId('button-discard-preparation').click();
  await expect(page.getByTestId('requirements-review')).toHaveCount(0);
  await expect(page.getByTestId('input-project-description')).toHaveValue('Build an equipment checkout tracker for our studio.');
  await expect(page.getByTestId('file-reference-0')).toBeVisible();
});

for (const change of ['description', 'files', 'disconnect'] as const) {
  test(`${change} invalidates prepared requirements before generation`, async ({ page, api }) => {
    await page.getByTestId('button-prepare-requirements').click();
    await expect(page.getByTestId('requirements-review')).toBeVisible();
    if (change === 'description') await page.getByTestId('input-project-description').fill('Create a new equipment scheduling app.');
    if (change === 'files') await page.getByTestId('input-reference-files').setInputFiles({ name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('New requirements') });
    if (change === 'disconnect') await page.getByTestId('button-google-authorize').click();
    await expect(page.getByTestId('requirements-review')).toHaveCount(0);
    expect(api.generationRequests).toHaveLength(0);
  });
}
