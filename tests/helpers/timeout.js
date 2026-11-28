export const SLOW_TEST_TIMEOUT_MS = 60000
export const SPAWN_WAIT_MS = 30000
export const E2E_WAIT_MS = 45000

const CI_SLOWDOWN = 3

export function slowMs(ms) {
  return process.env.CI ? ms * CI_SLOWDOWN : ms
}
