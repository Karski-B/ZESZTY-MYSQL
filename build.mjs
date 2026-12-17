// Budowanie: jeden samodzielny plik index.html (JS + CSS w środku), działający bez serwera i bez internetu.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes('--dev');

const res = await build({
  entryPoints: [join(root, 'src/ui/main.js')],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  minify: !watch,
  legalComments: 'none',
  charset: 'utf8',
  write: false,
  sourcemap: watch ? 'inline' : false,
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const order = ['base.css', 'apps.css', 'pma.css', 'tasks.css'];
const cssFiles = readdirSync(join(root, 'src/styles')).filter((f) => f.endsWith('.css')).sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
const css = cssFiles.map((f) => readFileSync(join(root, 'src/styles', f), 'utf8')).join('\n');

const html = `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Symulator XAMPP, phpMyAdmin i konsoli MySQL/MariaDB do nauki na egzamin INF.03 – działa w przeglądarce, bez instalacji.">
<title>Symulator XAMPP + MySQL – nauka INF.03</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="3" y="3" width="42" height="42" rx="9" fill="#e8742c"/><rect x="11" y="13" width="26" height="4" rx="2" fill="#fff"/><rect x="11" y="22" width="26" height="4" rx="2" fill="#fff"/><rect x="11" y="31" width="26" height="4" rx="2" fill="#fff"/></svg>')}">
<style>
${css}
</style>
</head>
<body>
<div id="app"><noscript><div class="noscript">Symulator wymaga włączonej obsługi JavaScriptu.</div></noscript></div>
<script>
${js}
</script>
</body>
</html>
`;
writeFileSync(join(root, 'index.html'), html);
console.log(`index.html: ${(html.length / 1024).toFixed(0)} KiB (JS ${(js.length / 1024).toFixed(0)} KiB, CSS ${(css.length / 1024).toFixed(0)} KiB)`);
