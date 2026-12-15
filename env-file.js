'use strict';

const fs = require('node:fs');

function decodeValue(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  const quote = value[0];
  if (quote === '"' || quote === "'") {
    let end = -1;
    for (let index = 1; index < value.length; index += 1) {
      if (value[index] === quote && (quote !== '"' || value[index - 1] !== '\\')) {
        end = index;
        break;
      }
    }
    const quoted = value.slice(1, end >= 0 ? end : undefined);
    return quote === '"'
      ? quoted.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : quoted;
  }
  const comment = value.search(/(?:^|\s)#/);
  return (comment >= 0 ? value.slice(0, comment) : value).trim();
}

function parseEnv(source) {
  const values = {};
  for (const line of String(source ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    values[match[1]] = decodeValue(match[2]);
  }
  return values;
}

function loadEnvFile(filePath, target = process.env) {
  let source;
  try {
    source = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  const values = parseEnv(source);
  for (const [key, value] of Object.entries(values)) {
    if (target[key] === undefined || (target[key] === '' && key !== 'BASE_PATH')) target[key] = value;
  }
  return values;
}

module.exports = { decodeValue, loadEnvFile, parseEnv };
