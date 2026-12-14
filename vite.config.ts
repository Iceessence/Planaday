import { createHash } from 'node:crypto';
import { authored } from './src/help/authored';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { PLANADAY_RELEASE } from './src/core/releaseInfo';

/**
 * PD-009 / PF-05: Emits dist/offline-manifest.json containing every built JS/CSS/HTML chunk
 * so public/sw.js precaches ALL lazy studio chunks atomically on install!
 */
function planadayOfflineManifestPlugin(): Plugin {
  return {
    name: 'planaday-offline-manifest',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;
      const assets = new Set<string>(['/', '/index.html', '/manifest.webmanifest', '/icons/icon.svg']);
      const walk = (dir: string, relBase = '') => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full, rel);
          } else if (/\.(m?js|css|svg|png|webp|woff2|webmanifest|html)$/i.test(entry.name) || /^assets\/help-[a-f0-9]{64}\.json$/.test(rel) || /^alarm-sounds\/[a-z0-9_]+\.mp3$/.test(rel)) {
            assets.add(`/${rel.replace(/\\/g, '/')}`);
          }
        }
      };
      walk(distDir);
      const manifest = {
        version: PLANADAY_RELEASE.version,
        buildId: `planaday-${PLANADAY_RELEASE.version}-${Date.now().toString(36)}`,
        generatedAt: new Date().toISOString(),
        assets: Array.from(assets).sort(),
      };
      fs.writeFileSync(path.join(distDir, 'offline-manifest.json'), JSON.stringify(manifest, null, 2));
      const swPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swSource = fs.readFileSync(swPath, 'utf8');
        if (!swSource.includes(`planaday-sw-build: ${manifest.buildId}`)) {
          fs.writeFileSync(swPath, `${swSource.trimEnd()}\n// planaday-sw-build: ${manifest.buildId}\n`);
        }
      }
    },
  };
}

/**
 * Prompt 2.4.1A3 (Checkpoint K): controlled negative mutations. scripts/policy/mutation-run.ts sets PLANADAY_MUTANT to
 * a mutant description written from src/core/registry/behaviorContracts.ts; this transform applies its exact
 * replacements to the real source, in memory, only while Vitest runs. A build refuses to start with a mutant set, so a
 * mutation can never reach a release.
 */
function planadayMutantPlugin(): Plugin | null {
  const spec = process.env.PLANADAY_MUTANT;
  if (!spec) return null;
  if (!process.env.VITEST) throw new Error('PLANADAY_MUTANT is set: controlled mutations run only under Vitest, never in a build.');
  const mutant = JSON.parse(fs.readFileSync(spec, 'utf8')) as { id: string; file: string; edits: { find: string; replace: string }[]; marker: string };
  return {
    name: 'planaday-controlled-mutant',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0].replace(/\\/g, '/');
      if (!file.endsWith(`/${mutant.file}`)) return null;
      let text = code.replace(/\r\n/g, '\n');
      for (const edit of mutant.edits) {
        const count = text.split(edit.find).length - 1;
        if (count !== 1) throw new Error(`Mutant ${mutant.id}: the replaced text occurs ${count} times in ${mutant.file}`);
        text = text.replace(edit.find, () => edit.replace);
      }
      fs.writeFileSync(mutant.marker, `${mutant.id}\n`);
      return { code: text, map: null };
    },
  };
}

// Emit only serialized public data. The lazy reader holds the expected digest, never a server URL.
function helpEdition(): Plugin {
  const source = JSON.stringify({ format: 1, version: PLANADAY_RELEASE.version, articles: authored() });
  const digest = createHash('sha256').update(source).digest('hex');
  return {
    name: 'planaday-help-edition',
    config(_, { command }) {
      return { define: { __HELP_EXTERNAL__: command === 'build', __HELP_DIGEST__: JSON.stringify(digest) } };
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'assets/help-' + digest + '.json', source });
    },
  };
}

export default defineConfig({
  plugins: [react(), helpEdition(), planadayOfflineManifestPlugin(), planadayMutantPlugin()],
  build: {
    // CONT-005: Keep the shell's syntax downlevel. PDF.js preview has separate runtime requirements.
    target: ['chrome74', 'firefox78', 'safari13.1', 'es2019'],
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      // Offline Help entry. Guide & Help → Help Center loads it on demand (2.4.1A10); no URL route, startup import or debug flag.
      input: { index: path.resolve(__dirname, 'index.html'), helpCenter: path.resolve(__dirname, 'src/help/HelpCenter.tsx') },
      preserveEntrySignatures: 'exports-only',
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/node_modules/')) {
            if (norm.includes('/pdf-lib/')) return 'pdfEngine';
            if (norm.includes('/pdfjs-dist/')) return 'pdfRenderer';
            if (norm.includes('/tesseract.js/')) return 'ocrEngine';
            if (norm.includes('/fflate/')) return 'archive';
            if (
              norm.includes('/react/') ||
              norm.includes('/react-dom/') ||
              norm.includes('/scheduler/') ||
              norm.includes('/dexie/') ||
              norm.includes('/dexie-react-hooks/')
            ) {
              return 'vendor';
            }
            return undefined;
          }
          // Isolate heavy on-demand studios FIRST before shared core matching
          if (
            norm.includes('/src/components/Settings/SettingsView.tsx') ||
            norm.includes('/src/components/Settings/ConnectionManagerPanel.tsx') ||
            norm.includes('/src/components/Settings/StorageDiagnosticsPanel.tsx') ||
            norm.includes('/src/components/Settings/TrashView.tsx') ||
            norm.includes('/src/core/backup.ts') ||
            norm.includes('/src/core/storageDiagnostics.ts')
          ) {
            return 'settings';
          }
          if (norm.includes('/src/modules/studio/PdfStudioView.tsx') || norm.includes('/src/core/pdfEngine.ts')) {
            return 'pdfStudio';
          }
          if (norm.includes('/src/modules/studio/DocumentScannerView.tsx') || norm.includes('/src/core/documentScanner.ts')) {
            return 'scannerStudio';
          }
          if (
            norm.includes('/src/modules/kitchen/ReceiptsView.tsx') ||
            norm.includes('/src/modules/kitchen/ReceiptLibraryAndAnalytics.tsx') ||
            norm.includes('/src/core/receiptMoney.ts') ||
            norm.includes('/src/core/receiptParser.ts') ||
            norm.includes('/src/core/productCatalog.ts') ||
            norm.includes('/src/core/receiptReconciliation.ts')
          ) {
            return 'receiptStudio';
          }
          if (
            norm.includes('/src/core/mathEngine.ts') ||
            norm.includes('/src/core/spreadsheetEngine.ts') ||
            norm.includes('/src/modules/studio/CalculatorView.tsx') ||
            norm.includes('/src/modules/studio/SpreadsheetView.tsx') ||
            norm.includes('/src/modules/studio/PresentationView.tsx')
          ) {
            return 'mathOffice';
          }
          if (norm.includes('/src/modules/plan/TodaySpread.tsx')) {
            return 'todaySpread';
          }
          if (norm.includes('/src/components/Decor/') || norm.includes('/src/data/stickers.ts')) {
            return 'decor';
          }
          // Exact cold-boot shell & core files only — prevents pulling lazy studios into eager preload!
          if (
            norm.includes('/src/core/AppContext.tsx') ||
            norm.includes('/src/core/recordVisibility.ts') ||
            norm.includes('/src/core/db.ts') ||
            norm.includes('/src/core/repository.ts') ||
            norm.includes('/src/core/connectionManager.ts') ||
            norm.includes('/src/core/sync.ts') ||
            norm.includes('/src/core/blobCache.ts') ||
            norm.includes('/src/core/searchIndex.ts') ||
            norm.includes('/src/core/search.ts') ||
            norm.includes('/src/core/temporal.ts') ||
            norm.includes('/src/core/recurrence.ts') ||
            norm.includes('/src/core/planActions.ts') ||
            norm.includes('/src/core/capture.ts') ||
            norm.includes('/src/core/audio.ts') ||
            norm.includes('/src/core/alarmSchedule.ts') ||
            norm.includes('/src/core/nativeAlarms.ts') ||
            norm.includes('/src/core/releaseInfo.ts') ||
            norm.includes('/src/core/types.ts') ||
            norm.includes('/src/data/themes.ts') ||
            norm.includes('/src/data/sampleData.ts') ||
            norm.includes('/src/components/Shell/') ||
            norm.includes('/src/components/Common/ModalDialog.tsx') ||
            norm.includes('/src/components/Common/ToastStack.tsx') ||
            norm.includes('/src/components/Common/GlobalAlarmRingModal.tsx') ||
            norm.includes('/src/components/Common/QuickCaptureDialog.tsx') ||
            norm.includes('/src/components/Common/GlobalSearchDialog.tsx') ||
            norm.includes('/src/components/Common/CommandPalette.tsx') ||
            norm.includes('/src/components/Common/recordNavigation.ts') ||
            norm.includes('/src/components/Settings/OnboardingModal.tsx') ||
            norm.includes('/src/modules/time/ZenSheetOverlay.tsx')
          ) {
            return 'appCore';
          }
          // Keep Layout Explorer's 63 KB presentation comparison catalog out of the eager startup studioShared chunk.
          if (norm.includes('/src/core/registry/presentationRegistry.ts')) {
            return 'presentationRegistry';
          }
          // Prompt 2.4.1A4: the feature registry digest (about 62 KB) is read only by the Layout Explorer's Find a feature
          // tab; keep it, and the code that reads it, out of the eager startup studioShared chunk.
          if (norm.includes('/src/core/layout/featureDigest.generated.ts') || norm.includes('/src/core/layout/featureAccess.ts')) {
            return 'featureDigest';
          }
          // Non-boot shared helpers & catalogs live in a single lazy studioShared chunk (zero circularity!)
          if (
            norm.includes('/src/core/') ||
            norm.includes('/src/data/') ||
            norm.includes('/src/components/Common/')
          ) {
            return 'studioShared';
          }
          if (norm.includes('/src/modules/lab/')) return 'lab';
          if (norm.includes('/src/modules/planner/') || norm.includes('/src/modules/life/ReportsView.tsx')) {
            return 'digitalPlanner';
          }
          if (norm.includes('/src/modules/creative/')) return 'creativeStudios';
          if (norm.includes('/src/modules/studio/')) return 'visualCodeMedia';
          if (norm.includes('/src/modules/plan/') && !norm.includes('/src/modules/plan/TodaySpread.tsx')) {
            return 'calendarPlan';
          }
          if (norm.includes('/src/modules/mind/') || norm.includes('/src/modules/time/TimeSuiteView.tsx')) {
            return 'mindTime';
          }
          if (norm.includes('/src/modules/kitchen/') || norm.includes('/src/modules/life/')) {
            return 'kitchenLife';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: ['docs/**', 'node_modules/**', 'dist/**', 'dist-server/**'],
  },
});
