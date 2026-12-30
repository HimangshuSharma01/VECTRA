import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const manifestPath = path.join(distDir, 'manifest.json');

if (!fs.existsSync(manifestPath)) {
  console.error('dist/manifest.json not found — run `npm run build` first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const errors = [];

if (typeof manifest.name !== 'string' || manifest.name.length > 75) {
  errors.push(`manifest.name must be <= 75 chars (got ${manifest.name?.length ?? 0})`);
}
if (typeof manifest.description !== 'string' || manifest.description.length > 132) {
  errors.push(`manifest.description must be <= 132 chars (got ${manifest.description?.length ?? 0})`);
}
for (const [size, rel] of Object.entries(manifest.icons ?? {})) {
  if (!fs.existsSync(path.join(distDir, rel))) {
    errors.push(`Missing icon for ${size}px: dist/${rel}`);
  }
}

if (errors.length > 0) {
  console.error('Chrome Web Store package validation failed:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

const outName = `vectra-v${manifest.version}.zip`;
const outPath = path.join(rootDir, outName);
if (fs.existsSync(outPath)) {
  fs.unlinkSync(outPath);
}

if (process.platform === 'win32') {
  const stageDir = path.join(rootDir, '.pack-stage');
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.cpSync(distDir, stageDir, {
    recursive: true,
    filter: (src) => !src.endsWith('.map'),
  });
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path '${stageDir.replaceAll("'", "''")}\\*' -DestinationPath '${outPath.replaceAll("'", "''")}' -Force`,
      ],
      { stdio: 'inherit' },
    );
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
} else {
  execFileSync('zip', ['-r', '-q', outPath, '.', '-x', '*.map'], {
    cwd: distDir,
    stdio: 'inherit',
  });
}

const stats = fs.statSync(outPath);
const mb = (stats.size / (1024 * 1024)).toFixed(2);
console.log(`Packed ${outName} (${mb} MB)`);
console.log(`  name: ${manifest.name.length}/75 chars`);
console.log(`  description: ${manifest.description.length}/132 chars`);
console.log(`  version: ${manifest.version}`);
