import { defineConfig } from 'vite';

const SERVER = `localhost:${process.env.PORT ?? 3001}`;

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': `http://${SERVER}`,
      '/ws': { target: `ws://${SERVER}`, ws: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 2000, // Phaser alone is ~1.2 MB
    rolldownOptions: {
      input: { main: 'index.html', admin: 'admin.html' },
    },
  },
});
