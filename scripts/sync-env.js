#!/usr/bin/env node
// Generates gitignored js/config.js from .env so the browser app works
// across file://, npx serve, Live Server, and any static HTTP server.
'use strict';

const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');
const outPath = path.join(rootDir, 'js', 'config.js');

if (!fs.existsSync(envPath)) {
  console.error('Error: .env file not found at', envPath);
  process.exit(1);
}

const raw = fs.readFileSync(envPath, 'utf8');
const vars = {};

for (const rawLine of raw.split(/\r?\n/)) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) continue;
  const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
  const eqIdx = cleaned.indexOf('=');
  if (eqIdx === -1) continue;
  const key = cleaned.slice(0, eqIdx).trim();
  let val = cleaned.slice(eqIdx + 1).trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1);
  } else {
    const commentIdx = val.indexOf(' #');
    if (commentIdx !== -1) val = val.slice(0, commentIdx).trim();
  }
  if (key) vars[key] = val;
}

const url = (vars.SUPABASE_URL || '').trim();
const anonKey = (vars.SUPABASE_ANON_KEY || '').trim();

if (!url || !anonKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_ANON_KEY must be set in .env');
  process.exit(1);
}

const output = `// =============================================================================
// Supabase Configuration (auto-generated from .env — gitignored)
// Run: node scripts/sync-env.js
// =============================================================================
window.APP_CONFIG = {
  SUPABASE_URL: ${JSON.stringify(url)},
  SUPABASE_ANON_KEY: ${JSON.stringify(anonKey)}
};
`;

fs.writeFileSync(outPath, output, 'utf8');
console.log('Synced .env -> js/config.js');
