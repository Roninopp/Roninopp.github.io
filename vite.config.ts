import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function havokWasmPlugin(): Plugin {
  const wasmSourcePath = path.resolve(
    process.cwd(),
    'node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm',
  );

  return {
    name: 'havok-wasm-bundle',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.split('?')[0].endsWith('/havok/HavokPhysics.wasm')) {
          if (!fs.existsSync(wasmSourcePath)) {
            res.statusCode = 404;
            res.end('HavokPhysics.wasm not found in node_modules');
            return;
          }
          res.setHeader('Content-Type', 'application/wasm');
          res.setHeader('Cache-Control', 'public, max-age=3600');
          fs.createReadStream(wasmSourcePath).pipe(res);
          return;
        }
        next();
      });
    },
    generateBundle() {
      if (!fs.existsSync(wasmSourcePath)) {
        this.error(`Missing Havok WASM binary at ${wasmSourcePath}. Run npm install first.`);
        return;
      }
      this.emitFile({
        type: 'asset',
        fileName: 'havok/HavokPhysics.wasm',
        source: fs.readFileSync(wasmSourcePath),
      });
    },
  };
}

// Defaults to '/' (correct for https://roninopp.github.io/).
// Override with VITE_BASE_PATH=/repo-name/ for project pages or VITE_BASE_PATH=./ for Capacitor APK.
const basePath = process.env.VITE_BASE_PATH || '/';

export default defineConfig({
  base: basePath,
  plugins: [havokWasmPlugin()],
  optimizeDeps: {
    exclude: ['@babylonjs/havok'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/@babylonjs/havok')) {
            return 'havok';
          }
          if (id.includes('node_modules/@babylonjs/')) {
            return 'babylon';
          }
          return undefined;
        },
      },
    },
  },
});
