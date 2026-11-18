import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

// In dev, /docs/* and /web/* are the repository's own folders (the recordings and the pages being ported).
// The build lands in ../web/app, where ../../docs is the same folder, so no copy of the recordings is made.
const repo = path.resolve(__dirname, '..');
const types: Record<string, string> = { '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf' };
const repoFiles = (): Plugin => ({
  name: 'repo-files',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = decodeURIComponent((req.url || '').split('?')[0]);
      if (!/^\/(docs|web|core|tests|qnx|scripts)\/|^\/README\.md$/.test(url)) return next();
      const file = path.join(repo, url);
      if (!file.startsWith(repo) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    });
  },
});

export default defineConfig({
  base: './',
  plugins: [react(), repoFiles()],
  // the 3D hero's chunk (three.js + react-three-fiber, lazy-loaded under the headline) is about 950 kB minified, 255 kB gzipped
  build: { outDir: '../web/app', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
});
