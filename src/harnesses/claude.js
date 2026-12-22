import { createClaudeParser } from '../model/parsers/claude.js'
import { expandBin, finiteNumber, headLines, jsonLineReader, lastJsonLine, sumTokens, terminalText, tokenCount } from './common.js'

function claudeReply(log) {
  let words = null
  for (const line of String(log ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      continue
    }
    if (item?.type !== 'result' || item.parent_tool_use_id) continue
    if (item.is_error) continue
    const text = item.result
    if (typeof text !== 'string' || !text.trim()) continue
    words = text
  }
  return terminalText(words ?? '')
}

function claudeErrorTexts(log) {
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
    if (item?.type === 'error' || (item?.type === 'system' && item.subtype === 'error')) {
      texts.push([item.message, item.error?.message, typeof item.error === 'string' ? item.error : '', item.error?.type].filter((text) => typeof text === 'string' && text.trim() !== '').join(' '))
    }
  }
  return texts.filter((text) => text.trim() !== '')
}

function claudeFailure(log) {
  const texts = claudeErrorTexts(log)
  return texts.length > 0 ? texts[texts.length - 1] : null
}

function claudeLimited(log) {
  const text = claudeErrorTexts(log).join('\n')
  if (!text) return ''
  if (/overloaded(?:_error)?|\b529\b/i.test(text)) return 'overloaded'
  if (/rate[_ -]?limit(?:ed|_error)?|\b429\b/i.test(text)) return 'rate-limit'
  if (/usage limit(?: reached)?|quota/i.test(text)) return 'quota'
  return ''
}

function claudeUsage(log) {
  let peakTokens = null
  for (const line of String(log ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      continue
    }
    if (item?.type !== 'assistant' || item.parent_tool_use_id) continue
    const usage =
      item.message?.usage && typeof item.message.usage === 'object' && !Array.isArray(item.message.usage)
        ? item.message.usage
        : item.usage && typeof item.usage === 'object' && !Array.isArray(item.usage)
          ? item.usage
          : null
    if (!usage) continue
    const stepTokens = sumTokens([
      usage.input_tokens ?? usage.inputTokens,
      usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens,
      usage.cache_read_input_tokens ?? usage.cacheReadInputTokens,
    ])
    if (stepTokens !== null) {
      peakTokens = peakTokens === null ? stepTokens : Math.max(peakTokens, stepTokens)
    }
  }

  const line = lastJsonLine(log, (item) => item?.type === 'result')
  if (!line) return { costUsd: null, inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, peakTokens }
  const models = line.modelUsage && typeof line.modelUsage === 'object' ? Object.values(line.modelUsage).filter((item) => item && typeof item === 'object') : []
  if (models.length > 0) {
    return {
      costUsd: finiteNumber(line.total_cost_usd),
      inputTokens: sumTokens(models.flatMap((item) => [item.inputTokens, item.cacheCreationInputTokens, item.cacheReadInputTokens])),
      outputTokens: sumTokens(models.map((item) => item.outputTokens)),
      cacheReadTokens: sumTokens(models.map((item) => item.cacheReadInputTokens ?? item.cache_read_input_tokens)),
      cacheWriteTokens: sumTokens(models.map((item) => item.cacheCreationInputTokens ?? item.cache_creation_input_tokens)),
      peakTokens,
    }
  }
  const usage = line.usage && typeof line.usage === 'object' ? line.usage : {}
  return {
    costUsd: finiteNumber(line.total_cost_usd),
    inputTokens: sumTokens([usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens]),
    outputTokens: tokenCount(usage.output_tokens),
    cacheReadTokens: tokenCount(usage.cache_read_input_tokens ?? usage.cacheReadInputTokens),
    cacheWriteTokens: tokenCount(usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens),
    peakTokens,
  }
}

export function claudeContextWindow(log, model) {
  const line = lastJsonLine(log, (item) => item?.type === 'result')
  const reported = lastJsonLine(log, (item) => !item?.parent_tool_use_id && ((item?.type === 'system' && item.subtype === 'init' && item.model) || (item?.type === 'assistant' && (item.message?.model || item.model))))
  const usage = line?.modelUsage ?? {}
  const keys = Object.keys(usage)
  const reportedModel = reported?.message?.model || reported?.model
  const key = [reportedModel, model].find((name) => name && Object.hasOwn(usage, name)) ?? (keys.length === 1 ? keys[0] : null)
  const value = usage[key]?.contextWindow
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null
}

export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

export const claudeHarness = {
  key: 'claude',
  name: 'Claude Code',
  laneName: 'Claude Code',
  defaultProgram: 'claude',
  adapterType: 'claude_local',
  commitAuthor: { label: 'Claude', address: 'noreply@anthropic.com' },
  efforts: CLAUDE_EFFORTS,
  createParser: createClaudeParser,
  command({ cli, prompt, env = {}, folder, sessionId, mcpConfig, mode, reasoning } = {}) {
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose']
    if (cli.model) args.push('--model', cli.model)
    if (mode === 'plan' || mode === 'edits' || mode === 'auto') args.push('--permission-mode', mode === 'edits' ? 'acceptEdits' : mode)
    else args.push('--dangerously-skip-permissions')
    if (typeof mcpConfig === 'string' && mcpConfig.trim() !== '') args.push('--mcp-config', mcpConfig.trim())
    if (typeof sessionId === 'string' && sessionId !== '') args.push('--session-id', sessionId)
    const effort = reasoning ?? cli?.effort
    const level = typeof effort === 'string' ? effort.trim() : ''
    if (level !== '' && CLAUDE_EFFORTS.includes(level)) args.push('--effort', level)
    return { file: expandBin(cli.bin, env), args, cwd: folder }
  },
  readLine() {
    return jsonLineReader(createClaudeParser)
  },
  report(log) {
    return headLines(claudeReply(log))
  },
  reply(log) {
    return claudeReply(log)
  },
  failure(log) {
    return claudeFailure(log)
  },
  limited(log) {
    return claudeLimited(log)
  },
  usage(log) {
    return claudeUsage(log)
  },
}
