import { defineConfig } from 'vite';
import glsl from 'vite-plugin-glsl';

export default defineConfig({
  // Relative asset paths: works at the site root and under the GitHub Pages
  // project subpath (https://<user>.github.io/GitBoat/) without hardcoding it
  base: './',
  plugins: [glsl()],
  server: {
    port: 5173,
    open: true,
  },
  build: {
    // three.js alone is ~600 kB; keep vendor code in its own long-cached chunk
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          gsap: ['gsap'],
        },
      },
    },
  },
});
