import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';

const ROUTE_HTML_TARGETS = [
  'results/index.html',
  'task/index.html',
  'series/index.html',
  'compare/index.html',
  '404.html',
  '404/index.html',
];

function treatJsAsJsx() {
  return {
    name: 'dara-treat-js-as-jsx',
    enforce: 'pre',
    async transform(code, id) {
      if (!/\/src\/.*\.js$/.test(id.replace(/\\/g, '/'))) return null;
      return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
    },
  };
}

function writeRouteHtmls() {
  return {
    name: 'dara-write-route-htmls',
    closeBundle() {
      const outDir = path.resolve(__dirname, 'public');
      const indexHtml = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexHtml)) return;
      const html = fs.readFileSync(indexHtml);
      for (const rel of ROUTE_HTML_TARGETS) {
        const dest = path.join(outDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, html);
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  publicDir: false,
  plugins: [
    treatJsAsJsx(),
    react({ include: /\.(jsx|js|tsx|ts)$/ }),
    writeRouteHtmls(),
  ],
  optimizeDeps: {
    esbuildOptions: {
      loader: { '.js': 'jsx' },
    },
  },
  resolve: {
    alias: {
      gatsby: path.resolve(__dirname, 'src/lib/router.js'),
      'react-loadable': path.resolve(__dirname, 'src/lib/loadable.js'),
    },
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production'),
  },
  build: {
    outDir: 'public',
    emptyOutDir: true,
    manifest: 'vite-manifest.json',
    sourcemap: false,
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        manualChunks: {
          plotly: ['plotly.js/lib/core', 'plotly.js/lib/scatter', 'react-plotly.js/factory'],
          antd: ['antd', '@ant-design/icons'],
        },
      },
    },
  },
}));
