import { createCopilotSessionsReader } from '../copilot-sessions.js'

export const copilotServerHarness = {
  key: 'copilot',
  createSessionsReader: createCopilotSessionsReader,
}
