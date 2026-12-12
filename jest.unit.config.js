// Harness unit tests: no stack, no network (guard, scrubber, run id, fixtures).
/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  reporters: ['default', ['jest-junit', { outputDirectory: 'reports/junit', outputName: 'unit.xml' }]],
};
