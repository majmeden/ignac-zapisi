import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

function localStatePlugin(): Plugin {
  const statePath = path.resolve(__dirname, 'public/data/saved-state.json');

  return {
    name: 'local-state-api',
    configureServer(server) {
      server.middlewares.use('/api/state', (req, res, next) => {
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          if (fs.existsSync(statePath)) {
            res.end(fs.readFileSync(statePath, 'utf-8'));
          } else {
            res.end('{}');
          }
          return;
        }
        if (req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              JSON.parse(body);
              fs.mkdirSync(path.dirname(statePath), { recursive: true });
              fs.writeFileSync(statePath, body, 'utf-8');
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: true }));
            } catch (err) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: String(err) }));
            }
          });
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localStatePlugin()],
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
});
