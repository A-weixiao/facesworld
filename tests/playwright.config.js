import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.js',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  fullyParallel: false,

  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }]]
    : [['list']],

  use: {
    baseURL: process.env.BASE_URL || 'https://facesworld.pages.dev',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
  },

  projects: [
    // 阶段 1：登录一次，把状态存到 tests/.auth/user.json
    {
      name: 'setup',
      testMatch: /auth\.setup\.js/,
    },
    // 阶段 2：所有 spec 跑之前，从 setup 保存的状态恢复
    // 注意：storageState 路径相对于**本配置文件所在目录**（tests/），
    // 不是相对于仓库根目录 —— 写 'tests/.auth/...' 会拼成 tests/tests/...
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: '.auth/user.json',
      },
    },
  ],
});