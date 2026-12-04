import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..')
const FALLBACK_MAJOR = 24

export function neededNodeMajor(engines) {
  const match = /(\d+)/.exec(typeof engines === 'string' ? engines : '')
  return match ? Number(match[1]) : FALLBACK_MAJOR
}

function readNeededMajor() {
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
    return neededNodeMajor(pkg?.engines?.node)
  } catch {
    return FALLBACK_MAJOR
  }
}

export const NODE_MAJOR = readNeededMajor()

export function nodeVersionLine({ version = process.versions.node, platform = process.platform, needed = NODE_MAJOR } = {}) {
  const major = Number.parseInt(String(version).split('.')[0], 10)
  if (Number.isInteger(major) && major >= needed) return { ok: true, text: `Node ${version} is new enough.` }
  const fix = platform === 'linux'
    ? ` Linux Mint 22 and Ubuntu 24.04 install Node 18 from apt, which is too old. Install Node ${needed} with nvm (nvm install reads .nvmrc) or from nodejs.org, then run npm install again.`
    : ` Install Node ${needed} from nodejs.org, then run npm install again.`
  return { ok: false, text: `Node ${version} is too old. MachineRoom needs Node ${needed} or newer.${fix}` }
}
