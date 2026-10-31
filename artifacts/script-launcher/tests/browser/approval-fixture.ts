import { test as base, expect, type Request } from '@playwright/test';
import type { AppsScriptDraft, AppsScriptConfig, AppsScriptDeployment, AppsScriptPreparedRequirements, AppsScriptJob } from '@workspace/api-client-react';

export const fixedNow = new Date('2026-10-10T12:00:00.000Z');
export const htmlSource = '<!doctype html><html><body><img id="unsafe-source-image" src="https://unsafe.invalid/image" onerror="window.__sourceExecuted=true"><script>window.__sourceExecuted=true</script><h1>Literal & <source></h1></body></html>';

function makeDraft(sequence: number): AppsScriptDraft {
  return {
    title: `Review example ${sequence}`,
    files: [
      { name: 'Code', type: 'SERVER_JS', source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}\n' },
      { name: 'Index', type: 'HTML', source: htmlSource },
      { name: 'appsscript', type: 'JSON', source: '{\n  "webapp": {"access": "MYSELF", "executeAs": "USER_ACCESSING"}\n}' },
    ],
    capabilities: [{ service: 'Google Sheets', description: 'Read and write spreadsheet data.' }],
    expiresAt: new Date(fixedNow.getTime() + 30 * 60 * 1000).toISOString(),
    reviewToken: sequence.toString(16).padStart(64, '0'),
  };
}

const config: AppsScriptConfig = {
  googleClientId: 'mock-client.apps.googleusercontent.com',
  claudeReady: true,
  maxFileCount: 5,
  maxFileSizeBytes: 10 * 1024 * 1024,
  allowedExtensions: ['txt', 'csv'],
  oauthScopes: ['https://www.googleapis.com/auth/script.projects'],
};

export const mockDeployment: AppsScriptDeployment = {
  title: 'Review example',
  scriptId: 'mock-script',
  deploymentId: 'mock-deployment',
  webAppUrl: 'https://script.google.com/macros/s/mock-deployment/exec',
  editorUrl: 'https://script.google.com/d/mock-script/edit',
};

export interface ApprovalApi {
  publicDemo?: boolean;
  preparations: AppsScriptPreparedRequirements[];
  preparationRequests: Request[];
  prepareStatuses: number[];
  generateStatuses: number[];
  generated: AppsScriptDraft[];
  generationRequests: Request[];
  deploymentRequests: Request[];
  unexpectedRequests: string[];
  deployStatuses: number[];
  expectedDeploymentCount: number;
  job?: AppsScriptJob | null;
  holdJobs?: boolean;
  dropStartResponse?: boolean;
}

export const test = base.extend<{ api: ApprovalApi }>({
  api: async ({ page, context, baseURL }, use) => {
    const api: ApprovalApi = {
      generated: [],
      preparations: [],
      preparationRequests: [],
      prepareStatuses: [],
      generateStatuses: [],
      generationRequests: [],
      deploymentRequests: [],
      unexpectedRequests: [],
      deployStatuses: [],
      expectedDeploymentCount: 0,
    };
    await page.clock.install({ time: fixedNow });
    page.on('dialog', (dialog) => dialog.accept());
    // GIS is controlled at its public boundary, not by changing React state.
    await context.addInitScript(() => {
      let authorizations = 0;
      Object.assign(window, {
        google: {
          accounts: {
            oauth2: {
              initTokenClient: (options: { callback: (response: { access_token: string }) => void }) => ({
                requestAccessToken: () => {
                  authorizations += 1;
                  options.callback({ access_token: `mock-access-${authorizations}` });
                },
              }),
            },
          },
        },
      });
    });
    // All API and external traffic is intercepted. Unknown calls fail the test
    // and cannot reach real generation, deployment, Google, or uploaded HTML.
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        const key = `${request.method()} ${url.pathname}`;
        switch (key) {
          case 'GET /api/apps-script/session':
            return route.fulfill({ json: { connected: (request.headers().cookie ?? '').includes('scriptlaunch_google=') } });
          case 'POST /api/apps-script/session':
            return route.fulfill({ headers: { 'Set-Cookie': `scriptlaunch_google=${'s'.repeat(43)}; Path=/api; HttpOnly; SameSite=Lax` }, json: { connected: true } });
          case 'DELETE /api/apps-script/session':
            return route.fulfill({ headers: { 'Set-Cookie': 'scriptlaunch_google=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0' }, json: { connected: false } });
          case 'GET /api/apps-script/jobs':
            return route.fulfill({ json: { job: api.job ?? null } });
          case 'GET /api/healthz':
            return route.fulfill({ json: { status: 'ok' } });
          case 'GET /api/projects':
            return route.fulfill({ json: [] });
          case 'GET /api/projects/analytics': {
            const startDate = url.searchParams.get('startDate')!;
            const endDate = url.searchParams.get('endDate')!;
            return route.fulfill({ json: { startDate, endDate, timeZone: url.searchParams.get('timeZone'), totalCreations: 0, daily: [{ date: startDate, count: 0 }] } });
          }
          case 'GET /api/apps-script/config':
            return route.fulfill({ json: config });
          case 'POST /api/apps-script/jobs/prepare':
          case 'POST /api/apps-script/prepare': {
            api.preparationRequests.push(request);
            const status = api.prepareStatuses.shift() ?? 200;
            if (status !== 200) return route.fulfill({ status, json: { error: 'Preparation unavailable. Your brief is unchanged.' } });
            const original = multipartField(request, 'description')!;
            const description = 'Equipment checkout tracker with admin/member roles.';
            const prepared: AppsScriptPreparedRequirements = {
              originalDescription: original, description,
              preparationToken: (api.preparations.length + 1).toString(16).padStart(64, '0'),
              expiresAt: new Date(fixedNow.getTime() + 30 * 60 * 1000).toISOString(),
              fixedTokenUpperBound: 4000,
              inputProcessing: {
                originalDescription: original,
                originalCharacters: original.length, originalReferenceCharacters: 0,
                condensed: original !== description, preparedDescription: description,
                countMethod: 'conservative-utf8', inputTokenBudget: 24000,
                inputTokenUpperBound: 4000 + Buffer.byteLength(description),
              },
            };
            api.preparations.push(prepared);
            if (url.pathname.includes('/jobs/')) {
              api.job = { id: multipartField(request, 'requestId') ?? '11111111-1111-4111-8111-111111111111', kind: 'preparation',
                state: api.holdJobs ? 'running' : 'completed', stage: api.holdJobs ? 'preparing' : 'completed',
                message: api.holdJobs ? 'Preparing requirements.' : 'Your requirements are ready.',
                startedAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(), prepared };
              return route.fulfill({ status: 202, json: api.job });
            }
            return route.fulfill({ json: prepared });
          }
          case 'POST /api/apps-script/jobs/generate':
          case 'POST /api/apps-script/generate': {
            api.generationRequests.push(request);
            const status = api.generateStatuses.shift() ?? 200;
            if (status !== 200) return route.fulfill({ status, json: { error: 'Generation unavailable. Your requirements are unchanged.' } });
            const draft = makeDraft(api.generated.length + 1);
            if (api.publicDemo) {
              draft.files.find(file => file.name === 'appsscript')!.source = JSON.stringify({
                webapp: { access: 'ANYONE_ANONYMOUS', executeAs: 'USER_DEPLOYING' },
              });
              draft.files.push({ name: 'ScriptLaunchData', type: 'SERVER_JS', source: 'var permission = {type: "anyone", role: "writer"};' });
              draft.capabilities.unshift({ service: 'Public demo and public spreadsheet', description: 'Anyone can use the demo without Google sign-in. Anyone with the sheet link can view, edit or delete stored records.' });
            }
            const preparation = api.preparations.find((p) => p.preparationToken === multipartField(request, 'preparationToken'));
            if (preparation) {
              const confirmedDescription = multipartField(request, 'confirmedDescription')!;
              draft.inputProcessing = {
                ...preparation.inputProcessing, confirmed: true,
                preparedDescription: confirmedDescription,
                inputTokenUpperBound: preparation.fixedTokenUpperBound + Buffer.byteLength(confirmedDescription),
              };
            }
            api.generated.push(draft);
            if (url.pathname.includes('/jobs/')) {
              api.job = { id: multipartField(request, 'requestId') ?? '22222222-2222-4222-8222-222222222222', kind: 'generation',
                state: api.holdJobs ? 'running' : 'completed', stage: api.holdJobs ? 'generating' : 'completed',
                message: api.holdJobs ? 'Writing file 2 of 5: Index.' : 'Your project is complete and ready for source review.',
                startedAt: fixedNow.toISOString(), updatedAt: fixedNow.toISOString(), draft };
              if (api.dropStartResponse) { api.dropStartResponse = false; return route.abort('failed'); }
              return route.fulfill({ status: 202, json: api.job });
            }
            return route.fulfill({ json: draft });
          }
          case 'POST /api/apps-script/deploy': {
            api.deploymentRequests.push(request);
            const status = api.deployStatuses.shift() ?? 200;
            return route.fulfill({
              status,
              json: status === 200 ? { ...mockDeployment, ...(api.publicDemo ? { publicDemo: true } : {}) } : { error: 'Google authorization failed. Reconnect and try again.' },
            });
          }
          default:
            api.unexpectedRequests.push(key);
            return route.abort('blockedbyclient');
        }
      }
      if (url.origin !== new URL(baseURL!).origin) {
        // Fonts and development tooling need no real network access.
        if (url.hostname === 'unsafe.invalid' || url.hostname.endsWith('google.com')) {
          api.unexpectedRequests.push(request.url());
        }
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    await page.goto('/');
    await expect(page.getByTestId('button-google-authorize')).toBeEnabled();
    await page.getByTestId('button-google-authorize').click();
    await expect(page.getByTestId('button-google-authorize')).toHaveText('Disconnect');
    await page.getByTestId('input-project-description').fill('Build an equipment checkout tracker for our studio.');
    await use(api);
    // Catch late calls too, rather than inspecting only a snapshot of the log.
    await page.waitForTimeout(100);
    expect(api.unexpectedRequests).toEqual([]);
    expect(api.deploymentRequests).toHaveLength(api.expectedDeploymentCount);
  },
});

export { expect };

export function multipartField(request: Request, name: string) {
  return request.postData()?.match(new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`))?.[1];
}
