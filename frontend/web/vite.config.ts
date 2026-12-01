import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// In development the API runs on 127.0.0.1:3000; the dev server forwards /v1 to it so the browser
// talks to one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/v1': 'http://127.0.0.1:3000' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
  },
});
