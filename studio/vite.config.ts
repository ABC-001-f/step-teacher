import { defineConfig } from 'vite';

const backend = process.env.STEP_TEACHER_BACKEND ?? 'http://127.0.0.1:8765';

// JSX is compiled by Vite's built-in esbuild (automatic runtime), so no extra plugin is needed.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': backend,
      '/files': backend,
      '/fonts': backend,
      '/previews': backend,
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 4000 },
});
