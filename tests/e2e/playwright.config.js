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
    //
    // storageState 相对于**配置文件所在目录**（现在是 tests/e2e/）。
    // 登录态统一放在 tests/.auth/，所以这里要退一层写成 '../.auth/...'。
    // .auth/ 已被 tests/.gitignore 忽略，不会入库。
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: '../.auth/user.json',
      },
    },
  ],
});