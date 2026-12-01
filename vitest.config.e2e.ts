import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://gym:gym@localhost:5433/gym_test',
      GYM_TIMEZONE: 'Africa/Lagos',
      WEB_ORIGIN: 'http://localhost:3000',
      STORAGE_DRIVER: 'memory',
      CHECKIN_THROTTLE_SECONDS: '0',
      API_URL: 'http://localhost:3001',
    },
  },
});
