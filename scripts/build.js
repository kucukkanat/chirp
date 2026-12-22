import { build } from 'esbuild'
import { copyFile } from 'node:fs/promises'
const bundle = (entry, out, options = {}) =>
  build({
    entryPoints: [entry],
    outfile: 'docs/' + out,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    ...options,
  })
await bundle('src/index.js', 'lib/chirp.js', {
  plugins: [
    {
      name: 'sibling-worklet',
      setup(b) {
        b.onLoad({ filter: /src\/index\.js$/ }, async ({ path }) => ({
          contents: (await (await import('node:fs/promises')).readFile(path, 'utf8')).replace(
            '../docs/lib/worklet.js',
            './worklet.js',
          ),
        }))
      },
    },
  ],
})
await bundle('src/worklet.js', 'lib/worklet.js')
await copyFile('src/index.d.ts', 'docs/lib/chirp.d.ts')
await bundle('scripts/coil.js', 'assets/coil.js', { minify: true })
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
await copyFile('llms.txt', 'docs/llms.txt')
const files = (await readdir('docs', { recursive: true }))
  .filter(
    (f) =>
      /\.(js|css|html|woff2|svg|png|webp|txt|webmanifest|ts)$/.test(f) &&
      f !== 'sw.js' &&
      !f.includes('LICENSE'),
  )
  .sort()
const digest = createHash('sha256')
const template = await readFile('scripts/cache-template.txt', 'utf8')
digest.update(template)
for (const f of files) digest.update(f).update(await readFile('docs/' + f))
files.push('./', 'hockey/', 'messages/', 'diagnostics/', 'spectrum/', 'connect/')
await writeFile(
  'docs/sw.js',
  template
    .replace('REVISION', digest.digest('hex').slice(0, 14))
    .replace('ASSETS', JSON.stringify(files)),
)
