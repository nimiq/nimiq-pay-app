import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  // Nimiq Pay reads the widget file and images from its web view, another origin than the dev server's.
  server: { cors: true },
})
