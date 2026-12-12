import { createCodexSessionsReader } from '../codex-sessions.js'

export const codexServerHarness = {
  key: 'codex',
  createSessionsReader: createCodexSessionsReader,
}
