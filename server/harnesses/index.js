import { HARNESSES as CLIENT_HARNESSES } from '../../src/harnesses/index.js'
import { agyServerHarness } from './agy.js'
import { claudeServerHarness } from './claude.js'
import { codexServerHarness } from './codex.js'
import { copilotServerHarness } from './copilot.js'
import { hermesServerHarness } from './hermes.js'
import { opencodeServerHarness } from './opencode.js'

const SERVER_HALVES = [claudeServerHarness, opencodeServerHarness, agyServerHarness, hermesServerHarness, codexServerHarness, copilotServerHarness]
const SERVER_HALF_BY_KEY = new Map(SERVER_HALVES.map((harness) => [harness.key, harness]))

const HARNESSES = CLIENT_HARNESSES.map((harness) => {
  const half = SERVER_HALF_BY_KEY.get(harness.key)
  return half ? { ...harness, ...half } : harness
})

export const SESSION_HARNESSES = HARNESSES.filter((harness) => typeof harness.createSessionsReader === 'function')
export const harnessByKey = Object.fromEntries(HARNESSES.map((harness) => [harness.key, harness]))
export const harnessByAdapter = Object.fromEntries(HARNESSES.map((harness) => [harness.adapterType, harness]))
