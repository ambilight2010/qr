import { defineConfig } from 'vite'
import { createHtmlPlugin } from 'vite-plugin-html'
import { minify } from 'terser'
import { readFile, writeFile } from 'node:fs/promises'

export default defineConfig({
  root: 'src',
  plugins: [
    createHtmlPlugin({
      minify: true
    }),
    {
      name: 'minify-inline-js',
      async closeBundle() {
        const filePath = 'dist/index.html'
        let html = await readFile(filePath, 'utf-8')
        const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/)
        if (scriptMatch) {
          const minified = await minify(scriptMatch[1], { compress: true, mangle: true })
          html = html.replace(scriptMatch[0], `<script>${minified.code}</script>`)
          await writeFile(filePath, html)
        }
      }
    }
  ],
  build: {
    outDir: '../dist',
    emptyOutDir: true
  }
})