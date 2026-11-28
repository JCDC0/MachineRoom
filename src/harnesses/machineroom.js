import { createClaudeParser } from '../model/parsers/claude.js'
import { finiteNumber, headLines, jsonLineReader, lastJsonLine, terminalText, tokenCount } from './common.js'

function resultLine(log) {
  return lastJsonLine(log, (item) => item?.type === 'result' && !item.parent_tool_use_id)
}

function machineroomReply(log) {
  const line = resultLine(log)
  const text = typeof line?.result === 'string' ? terminalText(line.result) : ''
  const pending = Array.isArray(line?.pendingReplies)
    ? line.pendingReplies.map((item) => (typeof item === 'string' ? terminalText(item) : '')).filter((item) => item !== '')
    : []
  if (pending.length === 0) return text
  const note = `Pending inbox messages:\n${pending.join('\n')}`
  return text !== '' ? `${text}\n${note}` : note
}

function machineroomPeak(log) {
  let peakTokens = null
  for (const line of String(log ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      continue
    }
    if (item?.type !== 'assistant') continue
    const usage = item.message?.usage
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) continue
    const stepTokens = tokenCount(usage.input_tokens)
    if (stepTokens !== null) peakTokens = peakTokens === null ? stepTokens : Math.max(peakTokens, stepTokens)
  }
  return peakTokens
}

function machineroomUsage(log) {
  const line = resultLine(log)
  const peakTokens = machineroomPeak(log)
  const peak = peakTokens === null ? {} : { peakTokens }
  if (!line) return { costUsd: null, inputTokens: null, outputTokens: null, ...peak }
  const usage = line.usage && typeof line.usage === 'object' ? line.usage : {}
  const cachedInputTokens = tokenCount(line.cached_input_tokens)
  const providers = line.providers && typeof line.providers === 'object' && !Array.isArray(line.providers)
    ? Object.entries(line.providers).filter(([name, calls]) => name.trim() !== '' && Number.isInteger(calls) && calls > 0)
    : []
  return {
    costUsd: finiteNumber(line.total_cost_usd),
    inputTokens: tokenCount(usage.input_tokens),
    outputTokens: tokenCount(usage.output_tokens),
    ...(cachedInputTokens === null ? {} : { cachedInputTokens }),
    ...(providers.length === 0 ? {} : { providers: Object.fromEntries(providers) }),
    ...peak,
  }
}

function machineroomErrors(log) {
  const texts = []
  for (const line of String(log ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      continue
    }
    if (item?.type === 'result' && !item.parent_tool_use_id && item.is_error) {
      texts.push([item.result, item.error?.message, typeof item.error === 'string' ? item.error : '', item.error?.type].filter((text) => typeof text === 'string' && text.trim() !== '').join(' '))
      continue
    }
    if (item?.type === 'error') {
      texts.push([item.message, item.error?.message, typeof item.error === 'string' ? item.error : '', item.error?.type].filter((text) => typeof text === 'string' && text.trim() !== '').join(' '))
    }
  }
  return texts.filter((text) => text.trim() !== '')
}

function machineroomLimited(log) {
  const text = machineroomErrors(log).join('\n')
  if (!text) return ''
  if (/insufficient (?:balance|credit|quota)|\b402\b|quota/i.test(text)) return 'quota'
  if (/rate[_ -]?limit(?:ed|_error)?|\b429\b/i.test(text)) return 'rate-limit'
  if (/overloaded|\b503\b|\b529\b/i.test(text)) return 'overloaded'
  return ''
}

function scriptFile() {
  const url = new URL(['..', '..', 'scripts', 'mr-agent.mjs'].join('/'), import.meta.url)
  if (url.protocol !== 'file:') return 'scripts/mr-agent.mjs'
  const path = decodeURIComponent(url.pathname)
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
}

function nodeFile() {
  return typeof process !== 'undefined' && typeof process.execPath === 'string' ? process.execPath : 'node'
}

export const machineroomHarness = {
  key: 'machineroom',
  name: 'MachineRoom',
  laneName: 'MachineRoom',
  defaultProgram: 'node',
  adapterType: 'machineroom_local',
  createParser: createClaudeParser,
  command({ cli, prompt = '', folder, mode, bridgeUrl, orchestratorId, token, reasoning } = {}) {
    const cwd = typeof folder === 'string' && folder !== '' ? folder : '.'
    const env = {}
    if (typeof mode === 'string' && mode !== '') env.MACHINEROOM_PERMISSION_MODE = mode
    if (mode === 'ask') {
      if (typeof bridgeUrl === 'string' && bridgeUrl !== '') env.MACHINEROOM_BRIDGE = bridgeUrl
      if (typeof orchestratorId === 'string' && orchestratorId !== '') env.MACHINEROOM_ORCHESTRATOR_ID = orchestratorId
      if (typeof token === 'string' && token !== '') env.MACHINEROOM_ORCHESTRATOR_TOKEN = token
    }
    const args = [scriptFile(), '--model', String(cli?.model ?? ''), '--cwd', cwd]
    if (typeof reasoning === 'string' && reasoning !== '') args.push('--reasoning', reasoning)
    args.push(String(prompt))
    return {
      file: nodeFile(),
      args,
      cwd,
      ...(Object.keys(env).length > 0 ? { env } : {}),
    }
  },
  readLine() {
    return jsonLineReader(createClaudeParser)
  },
  report(log) {
    return headLines(machineroomReply(log))
  },
  reply(log) {
    return machineroomReply(log)
  },
  limited(log) {
    return machineroomLimited(log)
  },
  usage(log) {
    return machineroomUsage(log)
  },
}
