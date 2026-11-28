import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1', 'host.docker.internal'],
  },
  preview: {
    port: 5173,
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1', 'host.docker.internal'],
  },
});
