import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  // relative asset paths, so the build works at any URL (e.g. GitHub Pages' /DnDRoguelike/)
  base: './',
  plugins: [react()],
  // rot-js is written as modules but not marked as such, so Node can't load it alone.
  test: { server: { deps: { inline: ['rot-js'] } } },
})
