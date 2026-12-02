import { maskProfilePaths, normalise, relativeTo } from '../paths.js'
import { touchesForCommand } from '../commands.js'

const FAILURE = /(?:^|\n)\s*(?:[✖×]\s|not ok\b|FAIL(?:ED)?\b|\[exit [1-9]\d*\]|fatal:|\+?\s*CategoryInfo|Exception\b)/

export function looksFailed(output) {
  return FAILURE.test(String(output ?? ''))
}

export function shorten(text, limit = 72) {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}~` : flat
}

export const LINE_TAIL_LIMIT = 1024 * 1024

export function createLineReader(onLine) {
  let buffer = ''
  let skipping = false
  return {
    push(chunk, time) {
      if (skipping) {
        const at = String(chunk).indexOf('\n')
        if (at === -1) return
        skipping = false
        chunk = String(chunk).slice(at + 1)
      }
      buffer += chunk
      const parts = buffer.split(/\r?\n/)
      buffer = parts.pop()
      for (const line of parts) if (line) onLine(line, time)
      if (buffer.length > LINE_TAIL_LIMIT) {
        buffer = ''
        skipping = true
      }
    },
    flush(time) {
      const rest = buffer
      buffer = ''
      skipping = false
      if (rest) onLine(rest, time)
    },
  }
}

export function parseJson(line) {
  const start = line.indexOf('{')
  if (start === -1) return null
  try {
    return JSON.parse(line.slice(start))
  } catch {
    return null
  }
}

const dirSets = new WeakMap()

export function dirSetFor(dirs) {
  if (dirs instanceof Set) return dirs
  if (!Array.isArray(dirs)) return null
  let held = dirSets.get(dirs)
  if (!held) {
    held = { set: new Set(), at: 0 }
    dirSets.set(dirs, held)
  }
  while (held.at < dirs.length) {
    held.set.add(dirs[held.at])
    held.at += 1
  }
  return held.set
}

function isAbsolutePath(rawPath) {
  const clean = normalise(rawPath).trim()
  return /^[A-Za-z]:\//.test(clean) || clean.startsWith('/')
}

function inWorktree(ctx, rawPath) {
  if (typeof ctx?.worktree === 'string' && ctx.worktree !== '' && relativeTo('', rawPath, ctx.worktree) !== null) return true
  if (!Array.isArray(ctx?.worktrees)) return false
  return ctx.worktrees.some((worktree) => typeof worktree === 'string' && worktree !== '' && relativeTo('', rawPath, worktree) !== null)
}

export function fileTouch(ctx, rawPath, tool) {
  const relative = relativeTo(ctx.rootName, rawPath, ctx.rootPath)
  if (relative === null) {
    if (isAbsolutePath(rawPath) && !inWorktree(ctx, rawPath)) {
      return { relative, touches: [], outsidePath: maskProfilePaths(String(rawPath).trim()) }
    }
    return { relative, touches: [] }
  }
  if (relative === '') return { relative, touches: [] }
  const isDir = Boolean(dirSetFor(ctx.dirs)?.has(relative))
  if (tool === 'read' && isDir) {
    return { relative, touches: [{ path: relative, mode: 'list', kind: 'dir' }] }
  }
  const mode = tool === 'read' ? 'read' : 'write'
  return { relative, touches: [{ path: relative, mode, kind: 'file' }] }
}

export function folderTouch(ctx, raw) {
  const relative = raw === undefined || raw === null || raw === '' ? '' : relativeTo(ctx.rootName, raw, ctx.rootPath)
  if (relative === null) return null
  return { path: relative, mode: 'list', kind: 'dir' }
}

export function commandTouch(ctx, command) {
  return touchesForCommand(command, ctx.files, ctx.dirs)
}

export function toolStart({ time, id, tool, label, touches, outsidePath, callKey, callName }) {
  const activity = { time, type: 'tool.start', id, tool, label, touches }
  if (callKey !== undefined) { activity.callKey = callKey; activity.callName = callName }
  if (typeof outsidePath === 'string' && outsidePath !== '' && (!Array.isArray(touches) || touches.length === 0)) {
    activity.outside = true
    activity.outsidePath = outsidePath
  }
  return activity
}

export function toolEnd({ time, id, ok, label, error }) {
  const activity = { time, type: 'tool.end', id, ok }
  if (label !== undefined) activity.label = label
  if (error !== undefined) activity.error = error
  return activity
}

export function labelFor(tool, relative, rawPath) {
  const shown = relative === null ? (String(rawPath).split(/[\\/]/).pop() ?? '') : relative || '.'
  return `${tool} ${shown}`
}

export function mcpPathOf(input) {
  const direct = input?.path ?? input?.file ?? input?.filePath ?? input?.file_path ?? input?.Path
  if (typeof direct === 'string' && direct !== '') return direct
  const nested = input?.arguments ?? input?.Arguments
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const value = nested.path ?? nested.file ?? nested.filePath ?? nested.file_path ?? nested.Path
    if (typeof value === 'string' && value !== '') return value
  }
  return ''
}

export function mcpLabelOf(name, input) {
  if (name === 'mcp_list_tools') {
    const server = typeof input?.server === 'string' ? input.server.trim() : typeof input?.ServerName === 'string' ? input.ServerName.trim() : ''
    return server === '' ? 'mcp list tools' : `mcp list tools ${server}`
  }
  let server = typeof input?.server === 'string' ? input.server.trim() : typeof input?.ServerName === 'string' ? input.ServerName.trim() : ''
  let tool = typeof input?.tool === 'string' ? input.tool.trim() : typeof input?.ToolName === 'string' ? input.ToolName.trim() : ''
  if (name.startsWith('mcp__')) {
    const parts = name.split('__')
    server = parts[1] ?? ''
    tool = parts.slice(2).join('__')
  }
  const shown = [server, tool].filter((part) => part !== '').join(' ')
  return shown === '' ? `mcp ${name}` : `mcp ${shown}`
}
