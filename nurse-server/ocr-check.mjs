// Checks how the travel bill reader does on bill photos, without the server or the database.
// Run: node ocr-check.mjs <photo> [<photo> ...] [--date YYYY-MM-DD] [--text]
//   --date: the day the nurse chose (default today), for bills that print a date without the year.
//   --text: also print the text each pass read.
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { readBill } from './travel.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--date');
const near = at >= 0 ? args.splice(at, 2)[1] : new Date().toISOString().slice(0, 10);
const showText = args.includes('--text');
const files = args.filter((a) => a !== '--text');
if (!files.length) { console.log('Usage: node ocr-check.mjs <photo> [...] [--date YYYY-MM-DD] [--text]'); process.exit(1); }

for (const f of files) {
  const started = Date.now();
  const r = await readBill(await readFile(f), near);
  console.log(`\n${basename(f)}: amount ${r.amount == null ? 'not found' : `₹${r.amount}`}, date ${r.date ?? 'not found'} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  for (const p of r.passes) {
    console.log(`  ${p.name.padEnd(16)} amount ${p.amount ?? '-'}, date ${p.date ?? '-'}`);
    if (showText) console.log(p.text.replace(/^/gm, '      | '));
  }
}
process.exit(0);
