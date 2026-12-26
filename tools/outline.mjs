// Оглавление файла с диапазонами строк — чтобы читать нужный кусок, а не весь файл.
//   node tools/outline.mjs src/systems/CombatSystem.ts [слово]   — классы, методы, функции, константы
//   node tools/outline.mjs docs/combat.md [слово]                — заголовки и пункты «- **…»
// «слово» (регулярка без учёта регистра) оставляет строки, где оно есть в названии или внутри куска.
import { readFileSync } from 'node:fs';

const [file, word] = process.argv.slice(2);
if (!file) {
  console.error('node tools/outline.mjs <файл> [слово]');
  process.exit(1);
}
const lines = readFileSync(file, 'utf8').split(/\r?\n/);
const md = file.endsWith('.md');
const KEYWORDS = /^(if|for|while|switch|return|else|do|catch|try|throw|case|default|new|await)\b/;
const TOP = /^(export\s+)?(default\s+)?(abstract\s+)?(async\s+)?(class|function|interface|type|enum|const|let)\s+[\w$]+/;
const MEMBER = /^ {2}((public|private|protected|static|readonly|async|override|get|set)\s+)*[\w$#]+\s*(<[^>]*>)?\(/;
const ARROW = /^ {2}((public|private|protected|static|readonly)\s+)*[\w$#]+\s*(:[^=]+)?=\s*(async\s*)?\([^)]*\)[^=]*=>/;

const KEY = /^ {2}[\w$]+: [{[]\s*$/; // разделы конфига: `  tracers: {`

const items = [];
let inClass = false;
lines.forEach((l, i) => {
  if (md) {
    const h = /^#{1,4} /.test(l);
    if (h || /^- (\[.\] )?\*\*/.test(l)) items.push([i, h ? l : '  ' + l.replace(/^- (\[.\] )?/, '')]);
    return;
  }
  if (TOP.test(l)) {
    inClass = /\bclass\b/.test(l);
    items.push([i, l]);
  } else if (!inClass && KEY.test(l)) items.push([i, l]);
  else if (inClass && !KEYWORDS.test(l.trim()) && (MEMBER.test(l) || ARROW.test(l))) items.push([i, l]);
});
const re = word ? new RegExp(word, 'i') : null;
items.forEach(([start, text], k) => {
  const end = k + 1 < items.length ? items[k + 1][0] : lines.length;
  if (re && !re.test(lines.slice(start, end).join('\n'))) return;
  console.log(`${start + 1}-${end} ${text.replace(/\s*\{\s*$/, '').slice(0, 100)}`);
});
