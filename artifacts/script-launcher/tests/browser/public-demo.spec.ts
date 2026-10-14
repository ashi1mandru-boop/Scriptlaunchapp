import { test, expect } from './approval-fixture';

test('public review explains exposure before approval and deployment explains owner-only setup', async ({ page, api }, testInfo) => {
  api.publicDemo = true;
  await page.getByTestId('button-generate').click();
  const review = page.getByTestId('source-review');
  await expect(review).toBeVisible();
  await expect(review).toContainText('anyone can use it without Google sign-in');
  await expect(review).toContainText('running with your Google permissions');
  await expect(review).toContainText('Anyone with the link → Editor');
  await expect(review).toContainText('Anyone with the sheet link can view, edit or delete records');
  await expect(review).toContainText('You remain the owner');
  await expect(review).not.toContainText('This version is owner-only');
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  expect(api.deploymentRequests).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath('public-source-review.png'), fullPage: true });
  await page.getByTestId('input-approve-sources').check();
  api.expectedDeploymentCount = 1;
  await page.getByTestId('button-approve-deploy').click();
  await expect(page.getByTestId('deployment-result')).toBeVisible();
  await expect(page.getByTestId('public-demo-setup')).toContainText('initializeProjectData');
  await expect(page.getByTestId('public-demo-setup')).toContainText('Visitors then use the app without Google sign-in');
  await expect(page.getByTestId('public-demo-setup')).toContainText('Open Google Sheet');
  await expect(page.getByTestId('public-demo-setup')).toContainText('Anyone with the link → Editor');
  await expect(page.getByTestId('public-demo-setup')).toContainText('you remain Owner');
  expect(api.deploymentRequests[0].postDataJSON()).toEqual({ approved: true, draft: api.generated[0] });
  await page.screenshot({ path: testInfo.outputPath('public-deployment-setup.png'), fullPage: true });
});
