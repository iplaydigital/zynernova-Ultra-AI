'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseEnv } = require('../env-file');
const { normalizeBasePath } = require('../server');

const APP_ROOT = path.resolve(__dirname, '..');
const PLACEHOLDER = /replace-with|change-me/i;

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function encodeEnvValue(value) {
  const text = String(value);
  return /^[A-Za-z0-9_./:-]*$/.test(text)
    ? text
    : `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

function updateEnvFile(source, updates) {
  const lines = String(source || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  while (lines.length && lines.at(-1) === '') lines.pop();
  for (const [key, value] of Object.entries(updates)) {
    const assignment = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
    const matchingLines = [];
    lines.forEach((line, index) => { if (assignment.test(line)) matchingLines.push(index); });
    const entry = `${key}=${encodeEnvValue(value)}`;
    if (matchingLines.length) {
      matchingLines.forEach((index) => { lines[index] = index === matchingLines.at(-1) ? entry : `# superseded duplicate ${key}`; });
    } else {
      lines.push(entry);
    }
  }
  return `${lines.join('\n').replace(/\n*$/, '')}\n`;
}

function envValue(key, processEnv, fileEnv) {
  if (Object.hasOwn(processEnv, key) && processEnv[key] !== '') return String(processEnv[key]);
  if (Object.hasOwn(fileEnv, key)) return String(fileEnv[key]);
  return '';
}

function ensureSecret(key, currentValue, minimumLength, updates, processEnv, fileEnv) {
  if (Object.hasOwn(processEnv, key) && processEnv[key] && PLACEHOLDER.test(String(processEnv[key]))) {
    throw new Error(`${key} is a placeholder in Plesk Environment Variables. Remove it or replace it with a unique secret, then retry.`);
  }
  if (!currentValue || PLACEHOLDER.test(currentValue)) {
    const generated = crypto.randomBytes(key === 'ADMIN_PASSWORD' ? 24 : 48).toString('base64url');
    if (!Object.hasOwn(processEnv, key) || processEnv[key] === '' || PLACEHOLDER.test(String(fileEnv[key] || ''))) updates[key] = generated;
    return { value: generated, generated: true };
  }
  if (currentValue.length < minimumLength) {
    throw new Error(`${key} must be at least ${minimumLength} characters. Existing value was not changed; update it in Plesk or .env and retry.`);
  }
  return { value: currentValue, generated: false };
}

function setupPleskApp(options = {}) {
  const appRoot = path.resolve(options.appRoot || APP_ROOT);
  const processEnv = options.env || process.env;
  const nodeVersion = options.nodeVersion || process.versions.node;
  const [major, minor] = String(nodeVersion).split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 6)) {
    throw new Error(`Node.js 20.6 or newer is required; found ${nodeVersion}. Select a supported Node.js version in Plesk and retry.`);
  }

  for (const required of ['package.json', 'server.js']) {
    if (!fs.existsSync(path.join(appRoot, required))) throw new Error(`Plesk Application Root is missing ${required}: ${appRoot}`);
  }

  const envPath = path.join(appRoot, '.env');
  let source = '';
  try {
    const stat = fs.lstatSync(envPath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('.env must be a regular file, not a symlink.');
    source = fs.readFileSync(envPath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const fileEnv = parseEnv(source);
  const updates = {};

  const externalNodeEnv = Object.hasOwn(processEnv, 'NODE_ENV') && processEnv.NODE_ENV !== ''
    ? String(processEnv.NODE_ENV)
    : '';
  const fileNodeEnv = String(fileEnv.NODE_ENV || '');
  if (externalNodeEnv && externalNodeEnv !== 'production') {
    throw new Error(`NODE_ENV is ${externalNodeEnv} in Plesk Environment Variables. Set it to production, then retry.`);
  }
  if (fileNodeEnv && fileNodeEnv !== 'production') updates.NODE_ENV = 'production';
  else if (!externalNodeEnv && !fileNodeEnv) updates.NODE_ENV = 'production';

  const host = envValue('HOST', processEnv, fileEnv);
  if (!host) updates.HOST = '0.0.0.0';

  const rawBasePath = Object.hasOwn(processEnv, 'BASE_PATH') ? String(processEnv.BASE_PATH) :
    (Object.hasOwn(fileEnv, 'BASE_PATH') ? fileEnv.BASE_PATH : '/ai');
  const basePath = normalizeBasePath(rawBasePath);
  if (!Object.hasOwn(processEnv, 'BASE_PATH') && !Object.hasOwn(fileEnv, 'BASE_PATH')) updates.BASE_PATH = '/ai';

  const passwordResult = ensureSecret('ADMIN_PASSWORD', envValue('ADMIN_PASSWORD', processEnv, fileEnv), 16, updates, processEnv, fileEnv);
  const secretResult = ensureSecret('APP_SECRET', envValue('APP_SECRET', processEnv, fileEnv), 32, updates, processEnv, fileEnv);

  const homeDirectory = path.resolve(options.homeDirectory || processEnv.PLESK_HOME || os.homedir());
  if (!isWithin(homeDirectory, appRoot)) {
    throw new Error(`Application Root must be inside the Plesk subscription home (${homeDirectory}).`);
  }
  const existingDataDir = envValue('DATA_DIR', processEnv, fileEnv);
  const defaultPrivateDataDir = path.join(homeDirectory, 'private', 'zynernova-ultra-ai');
  let configuredDataDir = existingDataDir || defaultPrivateDataDir;
  let moveEmptyLocalDataToPrivate = false;
  if ((!Object.hasOwn(processEnv, 'DATA_DIR') || processEnv.DATA_DIR === '') && existingDataDir &&
      path.resolve(appRoot, existingDataDir) === path.join(appRoot, 'data')) {
    const localDataDir = path.join(appRoot, 'data');
    moveEmptyLocalDataToPrivate = !fs.existsSync(localDataDir) || fs.readdirSync(localDataDir).length === 0;
    if (moveEmptyLocalDataToPrivate) configuredDataDir = defaultPrivateDataDir;
  }
  const dataDirectory = path.resolve(appRoot, configuredDataDir);
  if ((!existingDataDir || moveEmptyLocalDataToPrivate) && (!Object.hasOwn(processEnv, 'DATA_DIR') || processEnv.DATA_DIR === '')) {
    updates.DATA_DIR = dataDirectory;
  }
  const publicDirectory = path.join(appRoot, 'public');
  if (isWithin(publicDirectory, dataDirectory)) {
    throw new Error(`DATA_DIR must be outside the Plesk Document Root (${publicDirectory}) to keep leads and uploads private.`);
  }

  if (Object.keys(updates).length) {
    const next = updateEnvFile(source, updates);
    const temporaryPath = `${envPath}.tmp-${process.pid}`;
    fs.writeFileSync(temporaryPath, next, { mode: 0o600 });
    fs.renameSync(temporaryPath, envPath);
  }
  if (fs.existsSync(envPath)) fs.chmodSync(envPath, 0o600);

  fs.mkdirSync(publicDirectory, { recursive: true, mode: 0o755 });
  fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dataDirectory, 'uploads'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(appRoot, 'tmp'), { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    fs.chmodSync(dataDirectory, 0o700);
    fs.chmodSync(path.join(dataDirectory, 'uploads'), 0o700);
  }

  const credentialsPath = path.join(dataDirectory, 'initial-admin-credentials.txt');
  if (passwordResult.generated) {
    const loginPath = `${basePath}/admin/` || '/admin/';
    const credentials = [
      'ZynerNova Ultra initial administrator login',
      `Login path: ${loginPath}`,
      `ADMIN_PASSWORD=${passwordResult.value}`,
      '',
      'Store this password in a password manager, sign in, then delete this file.'
    ].join('\n');
    fs.writeFileSync(credentialsPath, `${credentials}\n`, { mode: 0o600 });
  }
  if (fs.existsSync(credentialsPath) && process.platform !== 'win32') fs.chmodSync(credentialsPath, 0o600);

  if (options.installDependencies !== false) {
    const result = spawnSync(options.npmCommand || 'npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: appRoot,
      env: processEnv,
      encoding: 'utf8',
      stdio: 'inherit'
    });
    if (result.error) throw new Error(`Could not run npm ci: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`npm ci failed with exit code ${result.status ?? 'unknown'}.`);
  }

  fs.writeFileSync(path.join(appRoot, 'tmp', 'restart.txt'), `${new Date().toISOString()}\n`, { mode: 0o600 });

  const credentialText = fs.existsSync(credentialsPath) ? fs.readFileSync(credentialsPath, 'utf8') : '';
  const credentialsAvailable = credentialText.includes(`ADMIN_PASSWORD=${passwordResult.value}`);
  return {
    appRoot,
    basePath,
    credentialsPath: credentialsAvailable ? credentialsPath : '',
    dataDirectory,
    generatedAdminPassword: passwordResult.generated,
    generatedAppSecret: secretResult.generated,
    nodeVersion,
    applicationRoot: path.relative(homeDirectory, appRoot) || '.',
    startupFile: 'server.js',
    documentRoot: path.relative(homeDirectory, publicDirectory)
  };
}

if (require.main === module) {
  try {
    const result = setupPleskApp();
    console.log('Plesk application bootstrap completed.');
    console.log(`Application Root: ${result.applicationRoot}`);
    console.log(`Document Root: ${result.documentRoot}`);
    console.log(`Startup File: ${result.startupFile}`);
    console.log(`Private DATA_DIR: ${result.dataDirectory}`);
    console.log(`Node.js: ${result.nodeVersion}`);
    console.log('In Plesk, enable the Node.js application in Production mode and use the values above.');
    console.log('Passenger restart signal written to tmp/restart.txt.');
    if (result.credentialsPath) {
      console.log(`Initial admin credentials are still present in this private file. Retrieve them, save the password securely, then delete the file: ${result.credentialsPath}`);
    }
    if (result.generatedAppSecret) console.log('A new APP_SECRET was generated and stored with mode 0600; it is never printed.');
  } catch (error) {
    console.error(`Plesk setup failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { setupPleskApp, updateEnvFile };
