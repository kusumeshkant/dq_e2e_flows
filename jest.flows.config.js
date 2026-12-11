// L1 API flows + security suite, against TARGET=local (docker stack) or TARGET=uat.
// globalSetup runs env/guard.ts before any test; globalTeardown cleans the run's
// tagged data and FAILS the run if any is left (PLAN §12).
/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/flows/**/*.flow.test.ts', '<rootDir>/security/**/*.test.ts'],
  globalSetup: '<rootDir>/lib/jestGlobalSetup.ts',
  globalTeardown: '<rootDir>/lib/jestGlobalTeardown.ts',
  testTimeout: 120000, // Render UAT may be waking up
  maxWorkers: 2, // the backend rate-limits 200 requests / 15 min per IP
  reporters: ['default', ['jest-junit', { outputDirectory: 'reports/junit', outputName: 'flows.xml' }]],
};
