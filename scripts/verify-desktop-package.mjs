// Confirms a packaged Windows build contains the files Planaday needs at run time (Prompt 1.10C), so a missing updater or
// verifier fails the build instead of failing closed on the owner's computer.
// Usage: node scripts/verify-desktop-package.mjs [releaseDir]   (default desktop/release)
import { createRequire } from 'node:module';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REQUIRED = ['main.cjs', 'preload.cjs', 'storageIdentity.cjs', 'secureVault.cjs', 'updater.cjs', 'updateVerifier.cjs', 'web/index.html'];
const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop');
const releaseDir = path.resolve(process.argv[2] || path.join(desktopDir, 'release'));
const requireFromDesktop = createRequire(path.join(desktopDir, 'package.json'));
const asar = requireFromDesktop('@electron/asar');

function findAsar(dir, depth = 0) {
  if (depth > 4) return null;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name === 'app.asar' && statSync(full).isFile()) return full;
    if (statSync(full).isDirectory()) {
      const found = findAsar(full, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const archive = findAsar(releaseDir);
if (!archive) {
  console.error(`No app.asar found under ${releaseDir}.`);
  process.exit(1);
}
const listed = new Set(asar.listPackage(archive).map((p) => p.replace(/\\/g, '/').replace(/^\//, '')));
const missing = REQUIRED.filter((file) => !listed.has(file));
if (missing.length) {
  console.error(`The packaged app is missing: ${missing.join(', ')}`);
  process.exit(1);
}
const verifier = asar.extractFile(archive, 'updateVerifier.cjs').toString('utf8');
if (/\\?["'`]channelUrls\\?["'`]\s*:/.test(verifier)) {
  console.error('The packaged update verifier embeds software-update TEST trust.');
  process.exit(1);
}
console.log(`Packaged app contains ${REQUIRED.length} required files with production update trust (${path.relative(process.cwd(), archive)}).`);
