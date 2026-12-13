import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

const notices = [
  '@embedpdf/pdfium/LICENSE', '@embedpdf/pdfium/LICENSE.pdfium',
  'tesseract.js-core/LICENSE', 'fflate/LICENSE', 'fast-png/LICENSE',
].map(file => file + '\n' + readFileSync(new URL('./node_modules/' + file, import.meta.url), 'utf8'))

// Workspaces only copy dist/mcp.js. Keep WASM and both offline language packs
// inside it. The renderer is imported lazily in a short-lived worker.
await build({
  entryPoints: ['src/mcp.ts'],
  outfile: 'dist/mcp.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  loader: { '.wasm': 'binary', '.gz': 'binary' },
  footer: { js: '/*!\n' + notices.join('\n').replaceAll('*/', '* /') + '\n*/' },
  banner: { js: `import {createRequire as makeRequire} from 'node:module';
import {fileURLToPath as localFile} from 'node:url';
import {dirname as localDir} from 'node:path';
const require = makeRequire(import.meta.url), __filename = localFile(import.meta.url), __dirname = localDir(__filename);` },
})
