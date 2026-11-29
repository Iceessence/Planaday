import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [baseline, candidate] = process.argv.slice(2).map(root => path.resolve(root));
const loadParser = root => import(pathToFileURL(path.join(root, 'src/core/receiptParser.ts')));
const { parseReceiptText: before } = await loadParser(baseline);
const { parseReceiptText: after } = await loadParser(candidate);
const fixture = await readFile(path.join(candidate, 'tests/fixtures/trader-joes-0272-reconstructed.txt'), 'utf8');
const longReceipt = [
  'GROCERY STORE',
  '11/28/2026 14:30',
  ...Array.from({ length: 500 }, (_, index) => `GROCERY PRODUCT ${index + 1} 1.99`),
  'SUBTOTAL 995.00',
  'TAX 0.00',
  'TOTAL 995.00',
].join('\n');

function summarize(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const percentile = p => Number(ordered[Math.ceil(p * ordered.length) - 1].toFixed(3));
  return { medianMs: percentile(0.5), p95Ms: percentile(0.95) };
}

const result = {
  node: process.versions.node,
  os: `${os.platform()} ${os.release()}`,
  cpu: os.cpus()[0]?.model,
  warmupRunsPerBuild: 25,
  measurementsPerBuild: 100,
  scenarios: {},
};

for (const [scenario, text] of Object.entries({ reconstructedReceipt: fixture, longReceipt })) {
  const samples = { baseline: [], candidate: [] };
  const parsers = { baseline: before, candidate: after };
  for (let index = -25; index < 100; index++) {
    const buildOrder = index % 2 === 0 ? ['baseline', 'candidate'] : ['candidate', 'baseline'];
    for (const build of buildOrder) {
      const started = performance.now();
      parsers[build](text);
      if (index >= 0) samples[build].push(performance.now() - started);
    }
  }
  result.scenarios[scenario] = {
    rawLines: text.trim().split(/\r?\n/).length,
    baseline: summarize(samples.baseline),
    candidate: summarize(samples.candidate),
  };
}

console.log(JSON.stringify(result, null, 2));
