import type { NextConfig } from 'next';
import path from 'node:path';
const config: NextConfig = {
  turbopack: {
    root: path.resolve(process.cwd(), '../..'),
    resolveAlias: { react: './apps/web/node_modules/react', 'react-dom': './apps/web/node_modules/react-dom' },
  },
};
export default config;
