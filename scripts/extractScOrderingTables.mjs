// Extracts catalog number -> rating, nominal kV, TCC number from S&C specification bulletins into a
// reviewable JSON file. Usage:
//   node scripts/extractScOrderingTables.mjs --pdf bulletin.pdf --pages 10-15 --out tables.json
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readOrderingPage, splitWords } from '../analysis/scOrderingTables.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  return args;
}

export async function extractBulletin(pdfPath, pages) {
  const bytes = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await getDocument({ data: bytes, useSystemFonts: true }).promise;
  const entries = [];
  for (const pageNumber of pages) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    readOrderingPage(splitWords(content.items)).forEach(entry => entries.push({ page: pageNumber, ...entry }));
  }
  return entries;
}

function parsePages(spec) {
  const [from, to = from] = String(spec).split('-').map(Number);
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.pages || !args.out) throw new Error('Usage: --pdf <file> --pages <from-to> --out <file.json>');
  const entries = await extractBulletin(args.pdf, parsePages(args.pages));
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(args.pdf)).digest('hex');
  const result = { file: path.basename(args.pdf), url: args.url || null, title: args.title || null, accessedOn: args.accessed || null, sha256, pages: args.pages, entries };
  fs.writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`[sc-ordering] ${entries.length} catalog numbers from ${path.basename(args.pdf)} pages ${args.pages}`);
}

if (process.argv[1]?.endsWith('extractScOrderingTables.mjs')) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
