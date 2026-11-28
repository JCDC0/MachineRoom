import { join } from 'node:path'
import { gitEnv as withoutRepoEnv } from '../../server/programPath.js'
import { processTempRoot } from './tempRoot.js'

export { withoutRepoEnv }

export const TEST_GIT_ARGS = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.autocrlf=false',
  '-c', 'commit.gpgsign=false',
]

export function testGitEnv(base = process.env, extra = {}) {
  const noConfig = join(processTempRoot(), 'no-git-config')
  return {
    ...withoutRepoEnv(base),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_SYSTEM: noConfig,
    GIT_CONFIG_GLOBAL: noConfig,
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'core.fsmonitor',
    GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'core.autocrlf',
    GIT_CONFIG_VALUE_1: 'false',
    GIT_CONFIG_KEY_2: 'commit.gpgsign',
    GIT_CONFIG_VALUE_2: 'false',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'MachineRoom Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'MachineRoom Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    ...extra,
  }
}
