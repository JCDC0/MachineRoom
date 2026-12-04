import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NODE_MAJOR, neededNodeMajor, nodeVersionLine } from '../server/node-version.js'

describe('node version check', () => {
  it('reads the needed major from package.json engines', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    const nvmrc = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim()
    expect(NODE_MAJOR).toBe(neededNodeMajor(pkg.engines.node))
    expect(String(NODE_MAJOR)).toBe(nvmrc)
  })

  it('parses an engines range and falls back to 24', () => {
    expect(neededNodeMajor('>=24')).toBe(24)
    expect(neededNodeMajor('^26.1.0')).toBe(26)
    expect(neededNodeMajor(undefined)).toBe(24)
  })

  it('passes the needed version and newer', () => {
    expect(nodeVersionLine({ version: '24.0.0', needed: 24 })).toEqual({ ok: true, text: 'Node 24.0.0 is new enough.' })
    expect(nodeVersionLine({ version: '25.2.1', needed: 24 }).ok).toBe(true)
  })

  it('names the apt Node on Linux Mint and the fix', () => {
    const line = nodeVersionLine({ version: '18.19.1', platform: 'linux', needed: 24 })
    expect(line.ok).toBe(false)
    expect(line.text).toBe(
      'Node 18.19.1 is too old. MachineRoom needs Node 24 or newer. Linux Mint 22 and Ubuntu 24.04 install Node 18 from apt, which is too old. Install Node 24 with nvm (nvm install reads .nvmrc) or from nodejs.org, then run npm install again.',
    )
  })

  it('points to nodejs.org away from Linux', () => {
    const line = nodeVersionLine({ version: '22.11.0', platform: 'win32', needed: 24 })
    expect(line).toEqual({ ok: false, text: 'Node 22.11.0 is too old. MachineRoom needs Node 24 or newer. Install Node 24 from nodejs.org, then run npm install again.' })
  })

  it('fails an unreadable version', () => {
    expect(nodeVersionLine({ version: 'unknown', needed: 24 }).ok).toBe(false)
  })
})
