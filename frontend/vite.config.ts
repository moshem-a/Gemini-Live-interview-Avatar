import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const proxyHeader = env.VITE_PROXY_HEADER || 'XN1AJeG6CtFjsqBedX6G7O9zQDr1ZY0F';
    return {
      define: {
        // Generic placeholder for the GenAI SDK API key — not used (Vertex via proxy).
        'process.env.API_KEY': JSON.stringify('api-key-this-is-not-used-can-be-ignored!'),
        // Shared secret injected into the Vertex proxy shim. Must equal backend PROXY_HEADER.
        '__PROXY_HEADER__': JSON.stringify(proxyHeader),
      },
      server: {
        proxy: {
          // Target the Node.js backend in local dev.
          '/api-proxy': 'http://localhost:5000',
          '/api': 'http://localhost:5000',
          '/ws-proxy': { target: 'ws://localhost:5000', ws: true },
        },
      },
      plugins: [react()],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        },
      },
    };
});
