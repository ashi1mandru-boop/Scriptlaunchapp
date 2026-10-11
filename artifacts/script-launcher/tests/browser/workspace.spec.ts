import { test, expect } from '@playwright/test';
import type { AppsScriptDraft, ProjectVersion, SavedProject } from '@workspace/api-client-react';

test('saved projects load exact versions, update from history, survive reload, and deploy only after a fresh review', async ({ page, context, baseURL }) => {
  // UI-contract test. Atlas, Claude and Google writes are not contacted.
  const id = '92cbb647-7c93-4b86-8dbe-c52ed9964e73';
  const timestamp = new Date().toISOString();
  const project: SavedProject = { id, title: 'Equipment tracker', latestVersion: 2, createdAt: timestamp, updatedAt: timestamp };
  const versions = new Map<number, ProjectVersion>();
  const generationBodies: string[] = [];
  const deployments: unknown[] = [];
  const unknown: string[] = [];
  let reviews = 0;
  const files = (version: number) => [
    { name: 'Code', type: 'SERVER_JS' as const, source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
    { name: 'Index', type: 'HTML' as const, source: `<html><body><h1>Equipment version ${version}</h1><p id="bridge">Loading</p><a href="https://launcher.example.test/?project=${id}" target="_blank">Manage Project</a><script>
      google.script.run.withSuccessHandler(function(){document.body.dataset.fakeSuccess="yes"})
        .withFailureHandler(function(error){document.getElementById("bridge").textContent=error.message}).getRows();
      try { parent.document.body.dataset.previewEscaped="yes"; } catch(error) { document.body.dataset.isolated="yes"; }
      </script></body></html>` },
    { name: 'appsscript', type: 'JSON' as const, source: '{"webapp":{"access":"MYSELF","executeAs":"USER_ACCESSING"}}' },
  ];
  for (const version of [1, 2]) versions.set(version, { projectId: id, version, title: project.title, createdAt: timestamp, description: `Equipment version ${version}`, files: files(version) });
  const draft = (version: number): AppsScriptDraft => {
    const stored = versions.get(version)!;
    return {
      title: stored.title, files: stored.files, projectId: id, version, capabilities: [],
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      reviewToken: (++reviews).toString(16).padStart(64, '0'),
    };
  };
  await context.addInitScript(() => {
    Object.assign(window, { google: { accounts: { oauth2: { initTokenClient: (opts: { callback: (result: { access_token: string }) => void }) => ({
      requestAccessToken: () => opts.callback({ access_token: 'workspace-fixture-owner' }),
    }) } } } });
  });
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/healthz') return route.fulfill({ json: { status: 'ok' } });
      if (url.pathname === '/api/apps-script/config') return route.fulfill({ json: {
        googleClientId: 'fixture-client', claudeReady: true, databaseConfigured: true,
        maxFileCount: 5, maxFileSizeBytes: 10 * 1024 * 1024, allowedExtensions: ['txt'], oauthScopes: ['openid'],
      } });
      expect(req.headers().authorization).toBe('Bearer workspace-fixture-owner');
      if (url.pathname === '/api/projects/analytics') return route.fulfill({ json: {
        startDate: url.searchParams.get('startDate'), endDate: url.searchParams.get('endDate'), timeZone: url.searchParams.get('timeZone'),
        totalCreations: 0, daily: [{ date: url.searchParams.get('startDate'), count: 0 }],
      } });
      if (url.pathname === '/api/projects') return route.fulfill({ json: [project] });
      if (url.pathname === `/api/projects/${id}`) return route.fulfill({ json: { project, versions: [...versions.values()].map(({ files: _files, ...summary }) => summary) } });
      const match = url.pathname.match(/\/versions\/(\d+)(\/review)?$/);
      if (match) return route.fulfill({ json: match[2] ? draft(Number(match[1])) : versions.get(Number(match[1])) });
      if (url.pathname === '/api/apps-script/generate') {
        generationBodies.push(req.postData() ?? '');
        project.latestVersion += 1;
        const version = project.latestVersion;
        versions.set(version, { projectId: id, version, baseVersion: 1, title: project.title, description: 'Add return status', createdAt: new Date().toISOString(), files: files(version) });
        return route.fulfill({ json: draft(version) });
      }
      if (url.pathname === '/api/apps-script/deploy') {
        const body = req.postDataJSON() as { approved: boolean; draft: AppsScriptDraft };
        expect(body.approved).toBe(true);
        expect(body.draft.files).toEqual(versions.get(body.draft.version!)!.files);
        deployments.push(body);
        const result = { title: project.title, scriptId: 'fixture-script', deploymentId: 'fixture-deployment', webAppUrl: 'https://script.google.com/macros/s/fixture-deployment/exec', editorUrl: 'https://script.google.com/home/projects/fixture-script/edit' };
        project.deployment = result; versions.get(body.draft.version!)!.deployment = result;
        return route.fulfill({ status: 201, json: result });
      }
      unknown.push(`${req.method()} ${url.pathname}`); return route.abort();
    }
    if (url.origin !== new URL(baseURL!).origin) return route.abort();
    return route.continue();
  });
  await page.goto(`/?project=${id}`);
  await page.getByTestId('button-google-authorize').click();
  await expect(page.getByTestId('select-project')).toHaveValue(id);
  const preview = page.frameLocator('[data-testid="iframe-app-preview"]');
  await expect(preview.getByRole('heading', { name: 'Equipment version 2' })).toBeVisible();
  await expect(preview.locator('#bridge')).toContainText('Preview only');
  await expect(preview.locator('body')).toHaveAttribute('data-isolated', 'yes');
  await expect(preview.locator('body')).not.toHaveAttribute('data-fake-success', 'yes');
  await expect(page.locator('body')).not.toHaveAttribute('data-preview-escaped', 'yes');
  await expect(page.getByTestId('iframe-app-preview')).toHaveAttribute('sandbox', 'allow-scripts');
  expect(deployments).toHaveLength(0);
  await page.getByTestId('button-version-1').click();
  await expect(preview.getByRole('heading', { name: 'Equipment version 1' })).toBeVisible();
  await preview.getByRole('link', { name: 'Manage Project' }).click();
  await expect(preview.locator('#__sl_preview_notice')).toContainText('Links do not open');
  await page.getByTestId('input-project-description').fill('Add a returned checkbox without removing reservations.');
  await page.getByTestId('button-generate').click();
  await expect(page.getByTestId('source-review')).toBeVisible();
  expect(generationBodies[0]).toContain(id);
  expect(generationBodies[0]).toMatch(/name="baseVersion"\r?\n\r?\n1/);
  expect(generationBodies[0]).toMatch(/name="expectedVersion"\r?\n\r?\n2/);
  await expect(preview.getByRole('heading', { name: 'Equipment version 3' })).toBeVisible();
  await expect(page.getByTestId('button-version-3')).toBeVisible();
  await expect(page.getByTestId('button-version-1')).toBeVisible();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  expect(deployments).toHaveLength(0);

  // Reload loses only authentication/review, not immutable project versions.
  await page.reload();
  await expect(page.getByTestId('source-review')).toHaveCount(0);
  await page.getByTestId('button-google-authorize').click();
  await expect(preview.getByRole('heading', { name: 'Equipment version 3' })).toBeVisible();
  await page.getByTestId('button-review-version').click();
  await expect(page.getByTestId('input-approve-sources')).not.toBeChecked();
  await expect(page.getByTestId('button-approve-deploy')).toBeDisabled();
  expect(generationBodies).toHaveLength(1);
  await page.getByTestId('input-approve-sources').check();
  await page.getByTestId('button-approve-deploy').click();
  await expect(page.getByTestId('deployment-result')).toBeVisible();
  await expect(page.getByTestId('button-google-authorize')).toHaveText('Disconnect');
  expect(deployments).toHaveLength(1);
  await page.getByTestId('button-version-1').click();
  await expect(preview.getByRole('heading', { name: 'Equipment version 1' })).toBeVisible();
  expect(unknown).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByTestId('button-new-project').click();
  await expect(page.getByTestId('status-preview-empty')).toBeVisible();
  await expect(page.getByTestId('select-project')).toHaveValue('');
  await expect(page.getByTestId('button-review-version')).toHaveCount(0);
});
