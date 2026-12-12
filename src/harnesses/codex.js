import { createCodexParser } from '../model/parsers/codex.js'
import { expandBin, headLines, jsonLineReader, lastJsonLine, terminalText, tokenCount } from './common.js'

function codexReply(log) {
  let text = null
  for (const line of String(log ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      continue
    }
    const msg = item?.item?.type === 'agent_message' ? item.item : (item?.type === 'agent_message' ? item : null)
    if (!msg) continue
    const content = typeof msg.text === 'string' ? msg.text : (typeof msg.content === 'string' ? msg.content : (typeof msg.message === 'string' ? msg.message : ''))
    if (content.trim()) text = content
  }
  return terminalText(text ?? '')
}

function codexErrors(log) {
  const texts = []
  for (const line of String(log ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      if (/^(?:ERROR|Error|error)\b/.test(line.trim())) texts.push(line.trim())
      continue
    }
    const failed = item?.type === 'error' || item?.type === 'turn.failed' || item?.type === 'stream_error'
    const itemError = item?.item?.type === 'error'
    if (!failed && !itemError) continue
    const source = itemError ? item.item : item
    texts.push([source.message, source.error?.message, typeof source.error === 'string' ? source.error : '', source.error?.type].filter((text) => typeof text === 'string' && text.trim() !== '').join(' '))
  }
  return texts.filter((text) => text.trim() !== '')
}

function codexLimited(log) {
  const text = codexErrors(log).join('\n')
  if (!text) return ''
  if (/usage limit|quota/i.test(text)) return 'quota'
  if (/rate[_ -]?limit(?:ed|_error)?|\b429\b/i.test(text)) return 'rate-limit'
  if (/overloaded|\b503\b|\b529\b/i.test(text)) return 'overloaded'
  return ''
}

function isoReset(value) {
  if (value === null || value === undefined || value === '') return null
  const number = typeof value === 'number' ? value : Number(value)
  if (Number.isFinite(number)) {
    const date = new Date(number > 1e12 ? number : number * 1000)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function quotaFrom(line) {
  let item
  try {
    item = JSON.parse(String(line ?? ''))
  } catch {
    return null
  }
  if (item?.type !== 'event_msg' || item?.payload?.type !== 'token_count') return null
  const limits = item.payload.rate_limits
  if (!limits || typeof limits !== 'object') return null
  const windows = []
  for (const label of ['primary', 'secondary']) {
    const source = limits[label]
    if (!source || typeof source !== 'object') continue
    if (typeof source.used_percent !== 'number' || !Number.isFinite(source.used_percent)) continue
    const resetsAt = isoReset(source.resets_at)
    windows.push({ label, usedPercent: source.used_percent, resetsAt })
  }
  return windows.length > 0 ? { windows } : null
}

function codexUsage(log) {
  const line = lastJsonLine(log, (item) => item?.type === 'turn.completed' && item?.usage) ?? lastJsonLine(log, (item) => item?.usage)
  const usage = line?.usage
  if (!usage || typeof usage !== 'object') {
    return { costUsd: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null }
  }
  return {
    costUsd: null,
    inputTokens: tokenCount(usage.input_tokens),
    outputTokens: tokenCount(usage.output_tokens),
    cacheReadTokens: tokenCount(usage.cached_input_tokens),
    cacheWriteTokens: null,
  }
}

export const codexHarness = {
  key: 'codex',
  name: 'Codex',
  laneName: 'Codex',
  defaultProgram: 'codex',
  adapterType: 'codex_local',
  commitAuthor: { label: 'Codex', address: 'noreply@openai.com' },
  createParser: createCodexParser,
  command({ cli, prompt, env = {}, folder, reasoning, mode } = {}) {
    const effort = reasoning ?? cli?.effort
    const args = ['exec', '--json']
    if (cli?.model) args.push('--model', String(cli.model))
    const sandbox = mode === 'bypass' ? '' : mode === 'plan' ? 'read-only' : 'workspace-write'
    if (sandbox) args.push('--sandbox', sandbox)
    else args.push('--dangerously-bypass-approvals-and-sandbox')
    args.push('--skip-git-repo-check')
    if (effort) args.push('-c', `model_reasoning_effort=${effort}`)
    if (cli?.network === true && sandbox === 'workspace-write') args.push('-c', 'sandbox_workspace_write.network_access=true')
    for (const dir of Array.isArray(cli?.addDirs) ? cli.addDirs : []) {
      if (typeof dir === 'string') args.push('--add-dir', expandBin(dir, env))
    }
    args.push(prompt)
    return { file: expandBin(cli?.bin ?? 'codex', env), args, cwd: folder }
  },
  readLine() {
    return jsonLineReader(createCodexParser)
  },
  sessionIdFromLine(line) {
    const text = String(line ?? '').trim()
    if (!text.startsWith('{')) return ''
    try {
      const item = JSON.parse(text)
      if (item?.type !== 'thread.started') return ''
      const id = typeof item.thread_id === 'string' ? item.thread_id.trim() : ''
      return /^[A-Za-z0-9_-]+$/.test(id) ? id : ''
    } catch {
      return ''
    }
  },
  quotaFrom,
  report(log) {
    return headLines(codexReply(log))
  },
  reply(log) {
    return codexReply(log)
  },
  limited(log) {
    return codexLimited(log)
  },
  usage(log) {
    return codexUsage(log)
  },
}
