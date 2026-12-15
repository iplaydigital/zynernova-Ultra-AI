'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  createApplication,
  normalizeBasePath,
  normalizeApiBaseUrl,
  encryptSecret,
  decryptSecret,
  rankKnowledge,
  makeLeadId,
  isValidLeadId
} = require('../server');
const { loadEnvFile, parseEnv } = require('../env-file');
const { setupPleskApp } = require('../scripts/plesk-setup');

const ADMIN_PASSWORD = 'test-admin-password-long-enough';
const APP_SECRET = 'unit-test-secret-at-least-24-characters';

async function createTestApp(t, overrides = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zynernova-test-'));
  const app = createApplication({
    basePath: '/ai',
    dataDir,
    host: '127.0.0.1',
    port: 0,
    nodeEnv: 'test',
    adminPassword: ADMIN_PASSWORD,
    appSecret: APP_SECRET,
    ...overrides
  });
  await app.initialize();
  await app.listen(0, '127.0.0.1');
  const address = app.server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  return { app, baseUrl, dataDir };
}

async function login(baseUrl) {
  const response = await fetch(`${baseUrl}/ai/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: ADMIN_PASSWORD })
  });
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  return { response, cookie };
}

const validLead = (overrides = {}) => ({
  id: makeLeadId(),
  consent: true,
  score: 'Warm Lead',
  customer: { name: 'ทดสอบ ลูกค้า', phone: '0891234567', location: 'กรุงเทพฯ' },
  qualification: { monthlyBill: 4000, usage: 'mixed', roofArea: 40, taxBracket: 20, paymentPreference: 'both', timeline: '3m' },
  result: { size: 5, savings: 2200, price: 139000 },
  attachments: [],
  conversation: [{ role: 'user', step: 'bill', content: 'ค่าไฟ 4,000 บาท' }],
  ...overrides
});

test('base path, API base URL, and lead IDs are normalized/validated', () => {
  assert.equal(normalizeBasePath('/ai/'), '/ai');
  assert.equal(normalizeBasePath('/'), '');
  assert.throws(() => normalizeBasePath('ai'), /BASE_PATH/);
  assert.equal(normalizeApiBaseUrl('https://api.example.com/v1/'), 'https://api.example.com/v1');
  assert.throws(() => normalizeApiBaseUrl('http://api.example.com/v1', true), /HTTPS/);
  assert.throws(() => normalizeApiBaseUrl('https://user:pass@example.com/v1'), /username/);
  const id = makeLeadId();
  assert.match(id, /^ZN-\d{6}-[a-f0-9]{16}$/);
  assert.equal(isValidLeadId(id), true);
  assert.equal(isValidLeadId('ZN-256901-1234'), false);
  assert.throws(() => createApplication({ nodeEnv: 'production', adminPassword: '', appSecret: '' }), /ADMIN_PASSWORD/);
  assert.throws(() => createApplication({ brainMcpApiKey: 'short-brain-token' }), /BRAIN_MCP_API_KEY/);
  assert.throws(() => createApplication({
    nodeEnv: 'production',
    adminPassword: 'a-production-password-over-16-characters',
    appSecret: 'a-production-app-secret-with-more-than-32-characters',
    frameAncestors: '*'
  }), /FRAME_ANCESTORS/);
});

test('environment file parsing supports quotes while preserving Plesk-provided variables', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zynernova-env-file-'));
  const envPath = path.join(dataDir, '.env');
  await fs.writeFile(envPath, [
    '# comment',
    'export NORMAL=value',
    'QUOTED="value with spaces # kept"',
    "SINGLE='literal # text'",
    'INLINE=value # ignored comment',
    'BASE_PATH=/ai'
  ].join('\n'));
  const env = { NORMAL: 'from-plesk', BASE_PATH: '' };
  const parsed = loadEnvFile(envPath, env);
  assert.equal(parsed.NORMAL, 'value');
  assert.equal(env.NORMAL, 'from-plesk');
  assert.equal(env.QUOTED, 'value with spaces # kept');
  assert.equal(env.SINGLE, 'literal # text');
  assert.equal(env.INLINE, 'value');
  assert.equal(env.BASE_PATH, '');
  assert.deepEqual(parseEnv('KEY="line\\nnext"'), { KEY: 'line\nnext' });
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
});

test('Plesk one-click bootstrap creates private production config and is safe to rerun', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'zynernova-plesk-app-'));
  const homeDirectory = path.join(tempRoot, 'subscription-home');
  const appRoot = path.join(homeDirectory, 'httpdocs');
  await fs.mkdir(appRoot, { recursive: true });
  await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'test-plesk-app' }));
  await fs.writeFile(path.join(appRoot, 'server.js'), '// test startup');
  await fs.writeFile(path.join(appRoot, '.env'), [
    'NODE_ENV=development',
    'DATA_DIR=./data',
    'ADMIN_PASSWORD=replace-with-a-long-placeholder',
    'APP_SECRET=replace-with-a-long-placeholder'
  ].join('\n'));
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));

  const first = setupPleskApp({ appRoot, homeDirectory, env: {}, nodeVersion: '22.22.3', installDependencies: false });
  assert.equal(first.applicationRoot, 'httpdocs');
  assert.equal(first.startupFile, 'server.js');
  assert.equal(first.documentRoot, path.join('httpdocs', 'public'));
  assert.equal(first.basePath, '/ai');
  assert.equal(first.generatedAdminPassword, true);
  assert.equal(first.generatedAppSecret, true);
  assert.equal(first.dataDirectory, path.join(homeDirectory, 'private', 'zynernova-ultra-ai'));
  assert.equal(fsSync.existsSync(path.join(first.dataDirectory, 'uploads')), true);
  assert.equal(fsSync.existsSync(path.join(appRoot, 'public')), true);
  assert.equal(fsSync.existsSync(path.join(appRoot, 'tmp', 'restart.txt')), true);
  assert.equal(isValidLeadId(makeLeadId()), true);

  const envPath = path.join(appRoot, '.env');
  const writtenEnv = parseEnv(await fs.readFile(envPath, 'utf8'));
  assert.equal(writtenEnv.NODE_ENV, 'production');
  assert.equal(writtenEnv.HOST, '0.0.0.0');
  assert.equal(writtenEnv.DATA_DIR, first.dataDirectory);
  assert.equal(writtenEnv.ADMIN_PASSWORD.length >= 16, true);
  assert.equal(writtenEnv.APP_SECRET.length >= 32, true);
  const credential = await fs.readFile(first.credentialsPath, 'utf8');
  assert.match(credential, new RegExp(`ADMIN_PASSWORD=${writtenEnv.ADMIN_PASSWORD}`));
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(envPath)).mode & 0o777, 0o600);
    assert.equal((await fs.stat(first.dataDirectory)).mode & 0o777, 0o700);
  }

  const second = setupPleskApp({ appRoot, homeDirectory, env: {}, nodeVersion: '22.22.3', installDependencies: false });
  assert.equal(second.generatedAdminPassword, false);
  assert.equal(second.generatedAppSecret, false);
  assert.equal(second.credentialsPath, first.credentialsPath);
  assert.equal(parseEnv(await fs.readFile(envPath, 'utf8')).ADMIN_PASSWORD, writtenEnv.ADMIN_PASSWORD);
  await fs.unlink(first.credentialsPath);
  const afterCredentialRemoval = setupPleskApp({ appRoot, homeDirectory, env: {}, nodeVersion: '22.22.3', installDependencies: false });
  assert.equal(afterCredentialRemoval.credentialsPath, '');
});

test('Plesk bootstrap preserves non-empty existing DATA_DIR content', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'zynernova-plesk-data-'));
  const homeDirectory = path.join(tempRoot, 'subscription-home');
  const appRoot = path.join(homeDirectory, 'httpdocs');
  const localData = path.join(appRoot, 'data');
  await fs.mkdir(appRoot, { recursive: true });
  await fs.mkdir(localData);
  await fs.writeFile(path.join(appRoot, 'package.json'), '{}');
  await fs.writeFile(path.join(appRoot, 'server.js'), '// test startup');
  await fs.writeFile(path.join(localData, 'leads.json'), '[{"id":"keep-me"}]');
  await fs.writeFile(path.join(appRoot, '.env'), [
    'NODE_ENV=production', 'BASE_PATH=/ai', 'DATA_DIR=./data',
    'ADMIN_PASSWORD=existing-admin-password-long', 'APP_SECRET=existing-app-secret-long-enough-for-32'
  ].join('\n'));
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));

  const result = setupPleskApp({ appRoot, homeDirectory, env: {}, nodeVersion: '22.22.3', installDependencies: false });
  assert.equal(result.dataDirectory, localData);
  assert.equal(await fs.readFile(path.join(localData, 'leads.json'), 'utf8'), '[{"id":"keep-me"}]');
});

test('Plesk bootstrap rejects private data paths inside the document root and unsupported Node versions', async (t) => {
  const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'zynernova-plesk-invalid-'));
  await fs.writeFile(path.join(appRoot, 'package.json'), '{}');
  await fs.writeFile(path.join(appRoot, 'server.js'), '// test startup');
  t.after(() => fs.rm(appRoot, { recursive: true, force: true }));

  assert.throws(() => setupPleskApp({
    appRoot,
    homeDirectory: appRoot,
    env: {
      NODE_ENV: 'production', HOST: '0.0.0.0', BASE_PATH: '/ai',
      ADMIN_PASSWORD: 'valid-admin-password-long', APP_SECRET: 'valid-app-secret-that-is-at-least-32-chars',
      DATA_DIR: path.join(appRoot, 'public', 'uploads')
    },
    nodeVersion: '22.22.3', installDependencies: false
  }), /outside the Plesk Document Root/);
  assert.throws(() => setupPleskApp({ appRoot, env: {}, nodeVersion: '20.5.0', installDependencies: false }), /20.6 or newer/);
});

test('API key encryption authenticates ciphertext and rejects wrong secrets', () => {
  const ciphertext = encryptSecret('sk-example-key-do-not-use', APP_SECRET);
  assert.notEqual(ciphertext, 'sk-example-key-do-not-use');
  assert.equal(decryptSecret(ciphertext, APP_SECRET), 'sk-example-key-do-not-use');
  assert.throws(() => decryptSecret(ciphertext, 'a-different-secret-that-is-long-enough'));
});

test('Thai-aware retrieval ranks matching knowledge entries and the built-in solar brain covers customer and installer needs', async () => {
  const entries = [
    { id: 'tax', title: 'ภาษีและสิทธิ', content: 'ตรวจสอบเงื่อนไขภาษีก่อนยืนยัน', tags: ['ภาษี'] },
    { id: 'solar', title: 'โซลาร์เซลล์', content: 'ประเมินการใช้ไฟและแผงโซลาร์', tags: ['โซลาร์เซลล์', 'โซล่าเซลล์'] }
  ];
  assert.equal(rankKnowledge(entries, 'ช่วยดูภาษี ภาษีให้หน่อย', 2)[0].id, 'tax');
  assert.equal(rankKnowledge(entries, 'อยากติดตั้งโซลาร์เซลล์', 2)[0].id, 'solar');
  assert.deepEqual(rankKnowledge(entries, 'คำที่ไม่มีในคลัง', 2), []);

  const brain = JSON.parse(await fs.readFile(path.join(__dirname, '..', 'knowledge', 'knowledge-base.json'), 'utf8'));
  assert.equal(brain.version, 3);
  assert.ok(brain.entries.length >= 15);
  const ids = new Set(brain.entries.map((entry) => entry.id));
  for (const id of [
    'consultative-solar-discovery', 'solar-system-types-and-outages', 'preliminary-pv-sizing-and-yield',
    'battery-backup-load-sizing', 'roof-shading-site-survey', 'pv-equipment-and-protection',
    'solar-installation-project-workflow', 'solar-electrical-roof-safety', 'solar-commissioning-handover',
    'solar-first-line-troubleshooting', 'thailand-utility-and-permit-verification'
  ]) assert.ok(ids.has(id), `missing brain topic: ${id}`);

  assert.equal(rankKnowledge(brain.entries, 'อยากรู้ว่าไฟดับแล้วยังมีไฟสำรองจากแบตเตอรี่ไหม', 5)[0].id, 'battery-backup-load-sizing');
  assert.equal(rankKnowledge(brain.entries, 'หลังคารั่ว มีเงาต้นไม้ จะติดตั้งได้ไหม', 5)[0].id, 'roof-shading-site-survey');
  assert.equal(rankKnowledge(brain.entries, 'inverter offline alarm', 5)[0].id, 'solar-first-line-troubleshooting');
});

test('static site and subpath routes are served without exposing private files', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const home = await fetch(`${baseUrl}/ai/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(await home.text(), /ZynerNova AI/);

  const admin = await fetch(`${baseUrl}/ai/admin/`);
  assert.equal(admin.status, 200);
  assert.match(await admin.text(), /เข้าสู่ระบบหลังบ้าน/);
  const adminRedirect = await fetch(`${baseUrl}/ai/admin`, { redirect: 'manual' });
  assert.equal(adminRedirect.status, 308);
  assert.equal(adminRedirect.headers.get('location'), '/ai/admin/');

  const image = await fetch(`${baseUrl}/ai/assets/ultra-avatar.svg`);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /image\/svg\+xml/);

  const rootRedirect = await fetch(`${baseUrl}/`, { redirect: 'manual' });
  assert.equal(rootRedirect.status, 302);
  assert.equal(rootRedirect.headers.get('location'), '/ai/');
  assert.equal((await fetch(`${baseUrl}/ai/server.js`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/ai/data/leads.json`)).status, 404);
});

test('AI routes require consent and degrade cleanly when no provider is configured', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const health = await fetch(`${baseUrl}/ai/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);
  assert.equal(health.aiConfigured, false);

  const denied = await fetch(`${baseUrl}/ai/api/assistant`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: false, step: 'bill', answer: '4000', nextStep: 'usage' })
  });
  assert.equal(denied.status, 403);

  const assistant = await fetch(`${baseUrl}/ai/api/assistant`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, step: 'bill', answer: '4000', nextStep: 'usage', context: { bill: 4000 } })
  });
  assert.equal(assistant.status, 200);
  assert.deepEqual(await assistant.json(), { configured: false, reply: '' });

  const chat = await fetch(`${baseUrl}/ai/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, message: 'ถามเรื่องระบบโซลาร์', context: {} })
  });
  assert.equal(chat.status, 200);
  assert.equal((await chat.json()).configured, false);
});

test('admin login, encrypted settings, and authenticated API access work', async (t) => {
  const { baseUrl, dataDir } = await createTestApp(t);
  const unauthorized = await fetch(`${baseUrl}/ai/api/admin/settings`);
  assert.equal(unauthorized.status, 401);

  const wrong = await fetch(`${baseUrl}/ai/api/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' })
  });
  assert.equal(wrong.status, 401);

  const { response: loginResponse, cookie } = await login(baseUrl);
  assert.equal(loginResponse.status, 200);
  assert.ok(cookie);

  const settingsResponse = await fetch(`${baseUrl}/ai/api/admin/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-example-key-do-not-use',
      systemPrompt: 'You are a safe solar assistant that answers in Thai.'
    })
  });
  assert.equal(settingsResponse.status, 200);
  const responseBody = await settingsResponse.json();
  assert.equal(responseBody.settings.apiKeyConfigured, true);
  assert.equal(responseBody.settings.apiKeyLast4, '-use');
  assert.equal(JSON.stringify(responseBody).includes('sk-example-key-do-not-use'), false);

  const stored = await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8');
  assert.equal(stored.includes('sk-example-key-do-not-use'), false);
  assert.equal(decryptSecret(JSON.parse(stored).encryptedApiKey, APP_SECRET), 'sk-example-key-do-not-use');

  const logout = await fetch(`${baseUrl}/ai/api/admin/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(logout.status, 200);
  assert.equal((await fetch(`${baseUrl}/ai/api/admin/settings`, { headers: { Cookie: cookie } })).status, 401);
});

test('Lead API requires consent and provides the saved lead only to admin', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const lead = validLead();
  const denied = await fetch(`${baseUrl}/ai/api/leads`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...lead, consent: false })
  });
  assert.equal(denied.status, 400);

  const saved = await fetch(`${baseUrl}/ai/api/leads`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lead)
  });
  assert.equal(saved.status, 201);
  const savedBody = await saved.json();
  assert.equal(savedBody.saved, true);
  assert.equal(savedBody.id, lead.id);

  const { cookie } = await login(baseUrl);
  const response = await fetch(`${baseUrl}/ai/api/admin/leads`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.leads.length, 1);
  assert.equal(body.leads[0].customer.phone, '0891234567');
  assert.equal(body.leads[0].conversation[0].content, 'ค่าไฟ 4,000 บาท');
});

test('attachments are private, validated, and linked to a consented Lead', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mioAAAAASUVORK5CYII=';
  const upload = await fetch(`${baseUrl}/ai/api/attachments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, name: 'bill.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${pngBase64}`, step: 'bill' })
  });
  assert.equal(upload.status, 201);
  const { attachment, analysis } = await upload.json();
  assert.equal(attachment.mimeType, 'image/png');
  assert.equal(analysis.status, 'not-configured');

  const bad = await fetch(`${baseUrl}/ai/api/attachments`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, name: 'bad.svg', mimeType: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' })
  });
  assert.equal(bad.status, 415);

  const lead = validLead({ attachments: [{ id: attachment.id }] });
  const saveResponse = await fetch(`${baseUrl}/ai/api/leads`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lead)
  });
  assert.equal(saveResponse.status, 201);
  const { cookie } = await login(baseUrl);
  const download = await fetch(`${baseUrl}/ai/api/admin/attachments/${attachment.id}`, { headers: { Cookie: cookie } });
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /attachment/);
  assert.equal((await download.arrayBuffer()).byteLength, Buffer.from(pngBase64, 'base64').length);

  const privateDownload = await fetch(`${baseUrl}/ai/api/admin/attachments/${attachment.id}`);
  assert.equal(privateDownload.status, 401);
});

test('admin Knowledge Base validation rejects duplicate or malformed entries', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const { cookie } = await login(baseUrl);
  const response = await fetch(`${baseUrl}/ai/api/admin/knowledge`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ relations: { relates_to: 'เชื่อมโยงเพิ่มเติม' }, entries: [
      {
        id: 'policy', title: 'นโยบาย', category: 'compliance', content: 'ตรวจสอบก่อนยืนยัน', tags: ['ภาษี'],
        keywords: ['สิทธิประโยชน์', 'อัตรารับซื้อไฟ'], reviewStatus: 'needs-review', visibility: 'public',
        connections: [{ target: 'related', relation: 'relates_to' }]
      },
      { id: 'related', title: 'หัวข้อที่เชื่อมโยง', content: 'ข้อมูลเสริม', visibility: 'public' }
    ] })
  });
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.knowledge.version, 3);
  assert.equal(saved.knowledge.entries[0].reviewStatus, 'needs-review');
  assert.equal(saved.knowledge.entries[0].category, 'compliance');
  assert.deepEqual(saved.knowledge.entries[0].keywords, ['สิทธิประโยชน์', 'อัตรารับซื้อไฟ']);
  assert.equal(saved.knowledge.relations.relates_to, 'เชื่อมโยงเพิ่มเติม');
  const graph = await fetch(`${baseUrl}/ai/api/brain/graph`).then((response) => response.json());
  assert.equal(graph.edges.find((edge) => edge.source === 'policy').label, 'เชื่อมโยงเพิ่มเติม');
  assert.equal(rankKnowledge(saved.knowledge.entries, 'ต้องตรวจอัตรารับซื้อไฟ', 1)[0].id, 'policy');

  const duplicate = await fetch(`${baseUrl}/ai/api/admin/knowledge`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ entries: [
      { id: 'same', title: 'A', content: 'Content' },
      { id: 'same', title: 'B', content: 'Content' }
    ] })
  });
  assert.equal(duplicate.status, 400);

  const danglingConnection = await fetch(`${baseUrl}/ai/api/admin/knowledge`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ entries: [
      { id: 'node-a', title: 'หัวข้อ', content: 'เนื้อหา', connections: [{ target: 'missing-node', relation: 'uses' }] }
    ] })
  });
  assert.equal(danglingConnection.status, 400);
});

test('public Brain REST endpoints expose a dense graph, Thai search, traversal, and connector catalog', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const brains = await fetch(`${baseUrl}/ai/api/brain/brains`).then((response) => response.json());
  assert.equal(brains.brains.length, 8);
  assert.ok(brains.brains.some((brain) => brain.id === 'solar-sales'));
  assert.ok(brains.brains.some((brain) => brain.id === 'pv-engineering'));

  const stats = await fetch(`${baseUrl}/ai/api/brain/stats`).then((response) => response.json());
  assert.equal(stats.brainCount, 8);
  assert.equal(stats.noteCount, 19);
  assert.equal(stats.connectionCount, 126);
  assert.equal(stats.isolatedNodeCount, 0);

  const graph = await fetch(`${baseUrl}/ai/api/brain/graph?brainId=pv-engineering`).then((response) => response.json());
  assert.equal(graph.nodes.length, 5);
  assert.ok(graph.edges.length >= 10);
  assert.ok(graph.edges.every((edge) => edge.source && edge.target && edge.relation));

  const search = await fetch(`${baseUrl}/ai/api/brain/search?q=${encodeURIComponent('ไฟดับ แบตเตอรี่')}&limit=10`).then((response) => response.json());
  assert.equal(search.results[0].id, 'battery-backup-load-sizing');
  assert.ok(search.results.some((result) => result.match === 'connected'));
  assert.ok(search.results.every((result) => result.source));

  const traverse = await fetch(`${baseUrl}/ai/api/brain/traverse?id=roof-shading-site-survey&depth=2`).then((response) => response.json());
  assert.equal(traverse.found, true);
  assert.ok(traverse.steps.some((step) => step.brainId === 'safety-quality'));

  const connectors = await fetch(`${baseUrl}/ai/api/brain/connectors`).then((response) => response.json());
  assert.ok(connectors.connectors.some((connector) => connector.id === 'brain-mcp' && connector.path === '/ai/mcp'));
  assert.ok(connectors.connectors.some((connector) => connector.id === 'brain-events'));
});

test('MCP endpoint supports initialization, tools, resources, and read-only calls', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const call = async (method, params = {}, path = '/ai/mcp') => fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: `${method}-1`, method, params })
  });

  const initialize = await call('initialize').then((response) => response.json());
  assert.equal(initialize.result.protocolVersion, '2025-03-26');
  assert.equal(initialize.result.serverInfo.name, 'zynernova-ultra-brain');

  const tools = await call('tools/list', {}, '/ai/api/mcp').then((response) => response.json());
  const toolNames = tools.result.tools.map((tool) => tool.name);
  assert.ok(toolNames.includes('search_brain'));
  assert.ok(toolNames.includes('traverse_brain'));
  assert.ok(toolNames.includes('get_brain_graph'));
  assert.ok(toolNames.includes('list_connectors'));

  const answer = await call('tools/call', {
    name: 'search_brain', arguments: { query: 'หลังคารั่วและเงาบัง', limit: 5 }
  }).then((response) => response.json());
  const results = JSON.parse(answer.result.content[0].text).results;
  assert.equal(results[0].id, 'roof-shading-site-survey');

  const resources = await call('resources/list').then((response) => response.json());
  assert.ok(resources.result.resources.some((resource) => resource.name === 'Ultra brain graph stats'));
  const resourceRead = await call('resources/read', { uri: '/ai/api/brain/brains' }).then((response) => response.json());
  assert.equal(JSON.parse(resourceRead.result.contents[0].text).brains.length, 8);
  const unknownResource = await call('resources/read', { uri: 'https://unrelated.example/brains' }).then((response) => response.json());
  assert.equal(unknownResource.error.code, -32602);
});

test('AI chat and attachment analysis retrieve only public Brain notes', async (t) => {
  const requests = [];
  const { baseUrl } = await createTestApp(t, {
    aiApiKey: 'unit-test-ai-provider-key',
    fetch: async (url, options) => {
      requests.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  const { cookie } = await login(baseUrl);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const { knowledge } = await fetch(`${baseUrl}/ai/api/admin/knowledge`, { headers }).then((response) => response.json());
  knowledge.entries = [
    {
      id: 'public-ai-note', brainId: 'ultra-core', title: 'Public guidance configuration อ่านบิลค่าไฟ หน่วยไฟ โซลาร์เซลล์',
      summary: 'PUBLIC_GUIDANCE_TOKEN: check the site meter before sizing.',
      content: 'PUBLIC_GUIDANCE_TOKEN: check the site meter before sizing.', visibility: 'public', reviewStatus: 'approved'
    },
    {
      id: 'internal-ai-note', brainId: 'safety-quality', title: 'Private configuration',
      content: 'INTERNAL_SECRET_TOKEN: never expose this material.', visibility: 'internal', reviewStatus: 'approved'
    }
  ];
  assert.equal((await fetch(`${baseUrl}/ai/api/admin/knowledge`, { method: 'PUT', headers, body: JSON.stringify(knowledge) })).status, 200);

  const chat = await fetch(`${baseUrl}/ai/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, message: 'Please check the guidance and configuration.' })
  });
  assert.equal(chat.status, 200);
  assert.match(JSON.stringify(requests[0]), /PUBLIC_GUIDANCE_TOKEN/);
  assert.doesNotMatch(JSON.stringify(requests[0]), /INTERNAL_SECRET_TOKEN/);

  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mioAAAAASUVORK5CYII=';
  const upload = await fetch(`${baseUrl}/ai/api/attachments`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, name: 'invoice.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${pngBase64}` })
  });
  assert.equal(upload.status, 201);
  assert.match(JSON.stringify(requests[1]), /PUBLIC_GUIDANCE_TOKEN/);
  assert.doesNotMatch(JSON.stringify(requests[1]), /INTERNAL_SECRET_TOKEN/);
});

test('optional Brain bearer token separates public and internal knowledge in REST and MCP', async (t) => {
  const brainMcpApiKey = 'brain-api-test-token-long-enough-to-be-secure';
  const { baseUrl } = await createTestApp(t, { brainMcpApiKey });
  const { cookie } = await login(baseUrl);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const existing = await fetch(`${baseUrl}/ai/api/admin/knowledge`, { headers }).then((response) => response.json());
  existing.knowledge.brains.find((brain) => brain.id === 'safety-quality').visibility = 'internal';
  existing.knowledge.entries = [
    {
      id: 'public-note', brainId: 'ultra-core', title: 'ข้อมูลสาธารณะ', summary: 'public brain note', content: 'ข้อมูลสาธารณะสำหรับเชื่อมระบบ',
      visibility: 'public', reviewStatus: 'approved', connections: [
        { target: 'private-note', relation: 'relates_to' },
        { target: 'internal-entry', relation: 'relates_to' }
      ]
    },
    {
      id: 'private-note', brainId: 'safety-quality', title: 'ข้อมูลจากสมองภายใน', summary: 'internal brain note', content: 'ข้อความภายในที่ปกปิด',
      visibility: 'public', reviewStatus: 'approved', connections: []
    },
    {
      id: 'internal-entry', brainId: 'ultra-core', title: 'ข้อมูลภายใน', summary: 'internal entry', content: 'ข้อมูลที่ปกปิดตามระดับ entry',
      visibility: 'internal', reviewStatus: 'needs-review', connections: []
    }
  ];
  const saved = await fetch(`${baseUrl}/ai/api/admin/knowledge`, { method: 'PUT', headers, body: JSON.stringify(existing.knowledge) });
  assert.equal(saved.status, 200);

  const publicGraph = await fetch(`${baseUrl}/ai/api/brain/graph`).then((response) => response.json());
  assert.deepEqual(publicGraph.nodes.map((node) => node.id), ['public-note']);
  assert.deepEqual(publicGraph.edges, []);
  const publicBrains = await fetch(`${baseUrl}/ai/api/brain/brains`).then((response) => response.json());
  assert.ok(!publicBrains.brains.some((brain) => brain.id === 'safety-quality'));
  assert.equal((await fetch(`${baseUrl}/ai/api/brain/graph`, { headers: { Authorization: 'Bearer wrong-token' } })).status, 401);

  const privateHeaders = { Authorization: `Bearer ${brainMcpApiKey}` };
  const privateGraph = await fetch(`${baseUrl}/ai/api/brain/graph`, { headers: privateHeaders }).then((response) => response.json());
  assert.equal(privateGraph.nodes.length, 3);
  assert.equal(privateGraph.edges.length, 2);
  const privateSearch = await fetch(`${baseUrl}/ai/api/brain/search?q=ข้อความภายใน`, { headers: privateHeaders }).then((response) => response.json());
  assert.ok(privateSearch.results.some((result) => result.id === 'private-note'));

  const mcp = await fetch(`${baseUrl}/ai/mcp`, {
    method: 'POST', headers: { ...privateHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_brain_note', arguments: { id: 'private-note' } } })
  }).then((response) => response.json());
  assert.match(mcp.result.content[0].text, /ข้อความภายในที่ปกปิด/);
});

test('Brain SSE sends public stats and broadcasts Knowledge Base updates', async (t) => {
  const { baseUrl } = await createTestApp(t);
  const controller = new AbortController();
  const stream = await fetch(`${baseUrl}/ai/api/brain/events`, { signal: controller.signal });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  try {
    const ready = decoder.decode((await reader.read()).value);
    assert.match(ready, /event: brain.ready/);
    assert.match(ready, /"connectionCount":126/);

    const { cookie } = await login(baseUrl);
    const kbResponse = await fetch(`${baseUrl}/ai/api/admin/knowledge`, { headers: { Cookie: cookie } });
    const { knowledge } = await kbResponse.json();
    const saved = await fetch(`${baseUrl}/ai/api/admin/knowledge`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(knowledge)
    });
    assert.equal(saved.status, 200);
    const update = decoder.decode((await reader.read()).value);
    assert.match(update, /event: brain.updated/);
    assert.match(update, /"noteCount":19/);
  } finally {
    await reader.cancel().catch(() => {});
    controller.abort();
  }
});

test('admin can manage encrypted Providers, activate and test one, and apply enabled Skills to chat', async (t) => {
  const requests = [];
  const { baseUrl, dataDir } = await createTestApp(t, {
    fetch: async (url, options) => {
      requests.push({ url: String(url), options, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  assert.equal((await fetch(`${baseUrl}/ai/api/admin/providers`)).status, 401);
  const { cookie } = await login(baseUrl);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };

  const initialProviders = await fetch(`${baseUrl}/ai/api/admin/providers`, { headers }).then((response) => response.json());
  assert.deepEqual(initialProviders.providers, []);
  assert.deepEqual(initialProviders.presets.map((preset) => preset.type), ['openai', 'openrouter', 'compatible']);

  const defaults = await fetch(`${baseUrl}/ai/api/admin/skills`, { headers }).then((response) => response.json());
  assert.equal(defaults.skills.length, 3);
  assert.ok(defaults.skills.every((skill) => skill.enabled));

  const createdResponse = await fetch(`${baseUrl}/ai/api/admin/providers`, {
    method: 'POST', headers,
    body: JSON.stringify({
      name: 'Test OpenAI-compatible', type: 'compatible', baseUrl: 'https://model.example/v1',
      model: 'solar-model-v1', apiKey: 'sk-provider-test-secret'
    })
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  const providerId = created.provider.id;
  assert.equal(created.provider.apiKeyConfigured, true);
  assert.equal(created.provider.apiKeyLast4, 'cret');
  assert.equal(JSON.stringify(created).includes('sk-provider-test-secret'), false);
  const storedSettings = JSON.parse(await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8'));
  const storedProvider = storedSettings.providers.find((provider) => provider.id === providerId);
  assert.equal(storedProvider.encryptedApiKey.includes('sk-provider-test-secret'), false);
  assert.equal(decryptSecret(storedProvider.encryptedApiKey, APP_SECRET), 'sk-provider-test-secret');

  const activate = await fetch(`${baseUrl}/ai/api/admin/providers/active`, {
    method: 'PUT', headers, body: JSON.stringify({ providerId })
  });
  assert.equal(activate.status, 200);
  const selectedSettings = await fetch(`${baseUrl}/ai/api/admin/settings`, { headers }).then((response) => response.json());
  assert.equal(selectedSettings.settings.activeProviderId, providerId);
  assert.equal(selectedSettings.settings.activeProviderName, 'Test OpenAI-compatible');
  assert.equal(selectedSettings.settings.model, 'solar-model-v1');

  const testConnection = await fetch(`${baseUrl}/ai/api/admin/providers/${providerId}/test`, {
    method: 'POST', headers, body: '{}'
  });
  assert.equal(testConnection.status, 200);
  assert.equal(requests[0].url, 'https://model.example/v1/chat/completions');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer sk-provider-test-secret');

  const savedSkills = await fetch(`${baseUrl}/ai/api/admin/skills`, {
    method: 'PUT', headers,
    body: JSON.stringify({ skills: [
      { id: 'solar-style', name: 'Solar Style', description: 'Tone rules', instructions: 'Always explain that estimates are preliminary.', enabled: true }
    ] })
  });
  assert.equal(savedSkills.status, 200);
  assert.equal((await savedSkills.json()).skills[0].enabled, true);

  const chat = await fetch(`${baseUrl}/ai/api/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, message: 'ช่วยประเมินโซลาร์', context: {} })
  });
  assert.equal(chat.status, 200);
  assert.equal((await chat.json()).reply, 'OK');
  const chatRequest = requests[1];
  assert.match(chatRequest.body.messages[0].content, /Always explain that estimates are preliminary/);
  assert.match(chatRequest.body.messages[0].content, /สมองความรู้โซลาร์/);
  assert.match(chatRequest.body.messages[0].content, /anti-islanding/);
  assert.match(chatRequest.body.messages[0].content, /kWh/);
  assert.equal(chatRequest.body.model, 'solar-model-v1');

  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/mioAAAAASUVORK5CYII=';
  const upload = await fetch(`${baseUrl}/ai/api/attachments`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: true, name: 'bill.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${pngBase64}` })
  });
  assert.equal(upload.status, 201);
  assert.equal((await upload.json()).analysis.status, 'analyzed');
  assert.match(requests[2].body.messages[0].content, /Always explain that estimates are preliminary/);
  assert.match(requests[2].body.messages[0].content, /สมองความรู้โซลาร์/);
  assert.match(requests[2].body.messages[0].content, /หน่วยไฟ/);

  const duplicateSkill = await fetch(`${baseUrl}/ai/api/admin/skills`, {
    method: 'PUT', headers,
    body: JSON.stringify({ skills: [
      { id: 'repeat', name: 'First', instructions: 'One' },
      { id: 'repeat', name: 'Second', instructions: 'Two' }
    ] })
  });
  assert.equal(duplicateSkill.status, 400);

  const deleted = await fetch(`${baseUrl}/ai/api/admin/providers/${providerId}`, { method: 'DELETE', headers });
  assert.equal(deleted.status, 200);
  assert.equal((await deleted.json()).providers.length, 0);
  const health = await fetch(`${baseUrl}/ai/api/health`).then((response) => response.json());
  assert.equal(health.aiConfigured, false);
});

test('legacy AI settings migrate into a managed Provider without losing the encrypted key', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zynernova-migration-'));
  const legacyKey = encryptSecret('legacy-provider-key', APP_SECRET);
  await fs.writeFile(path.join(dataDir, 'settings.json'), JSON.stringify({
    baseUrl: 'https://legacy.example/v1', model: 'legacy-model', encryptedApiKey: legacyKey,
    systemPrompt: 'A legacy system prompt that is long enough.'
  }));
  const app = createApplication({
    basePath: '/ai', dataDir, host: '127.0.0.1', port: 0, nodeEnv: 'test',
    adminPassword: ADMIN_PASSWORD, appSecret: APP_SECRET
  });
  await app.initialize();
  await app.listen(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  const { cookie } = await login(baseUrl);
  const headers = { Cookie: cookie };
  const managed = await fetch(`${baseUrl}/ai/api/admin/providers`, { headers }).then((response) => response.json());
  assert.equal(managed.providers.length, 1);
  assert.equal(managed.providers[0].name, 'Imported legacy provider');
  assert.equal(managed.providers[0].active, true);
  assert.equal(managed.providers[0].apiKeyConfigured, true);
  const stored = JSON.parse(await fs.readFile(path.join(dataDir, 'settings.json'), 'utf8'));
  assert.equal(Object.hasOwn(stored, 'encryptedApiKey'), false);
  assert.equal(decryptSecret(stored.providers[0].encryptedApiKey, APP_SECRET), 'legacy-provider-key');
});

test('Provider credentials and model settings respect environment overrides', async (t) => {
  const { baseUrl } = await createTestApp(t, {
    aiApiKey: 'environment-api-key', aiBaseUrl: 'https://env.example/v1', aiModel: 'environment-model'
  });
  const { cookie } = await login(baseUrl);
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const created = await fetch(`${baseUrl}/ai/api/admin/providers`, {
    method: 'POST', headers,
    body: JSON.stringify({ name: 'Environment-backed', type: 'openai', model: 'stored-model' })
  });
  assert.equal(created.status, 201);
  const { provider } = await created.json();
  assert.equal(provider.apiKeyConfigured, true);
  assert.equal(provider.apiKeySource, 'environment');

  const active = await fetch(`${baseUrl}/ai/api/admin/providers/active`, {
    method: 'PUT', headers, body: JSON.stringify({ providerId: provider.id })
  });
  assert.equal(active.status, 200);
  const settings = await fetch(`${baseUrl}/ai/api/admin/settings`, { headers }).then((response) => response.json());
  assert.equal(settings.settings.baseUrl, 'https://env.example/v1');
  assert.equal(settings.settings.model, 'environment-model');
  assert.equal(settings.settings.apiKeySource, 'environment');

  const attemptedKeyChange = await fetch(`${baseUrl}/ai/api/admin/providers/${provider.id}`, {
    method: 'PUT', headers,
    body: JSON.stringify({ name: 'Environment-backed', type: 'openai', model: 'stored-model', apiKey: 'should-not-save' })
  });
  assert.equal(attemptedKeyChange.status, 400);
});
