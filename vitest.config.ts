import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    hookTimeout: 30000,
    // 測試 env 在此設定（先於所有 module import——ESM import 提升會讓測試內設 env 太晚）
    env: {
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://story:story@localhost:55434/story',
      STORY_APP_TOKEN: 'dev-token',
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname) } },
});
