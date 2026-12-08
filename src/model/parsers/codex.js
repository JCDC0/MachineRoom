import { commandTouch, createLineReader, fileTouch, labelFor, looksFailed, mcpLabelOf, parseJson, shorten, toolEnd, toolStart } from './common.js'

function isWrite(kind) {
  return /^(add|create|new|write)/i.test(String(kind ?? ''))
}

function statusOk(status) {
  if (status === undefined || status === null || status === '') return true
  if (typeof status === 'boolean') return status
  if (typeof status === 'object') {
    if (typeof status.ok === 'boolean') return status.ok
    if (typeof status.status === 'string') return status.status === 'succeeded'
    return true
  }
  return status === 'succeeded'
}

export function createCodexParser(ctx) {
  const out = []
  const calls = new Map()
  let counter = 0
  let runOk = true
  const anonymous = new Map()
  const parentKey = ctx?.agentKey ?? 'agent'

  function itemId(item, prefix, isComplete) {
    if (item.id != null && String(item.id) !== '') return String(item.id)
    const key = String(item.type ?? prefix)
    const pending = anonymous.get(key) ?? []
    if (isComplete) {
      const match = key === 'mcp_tool_call' && item.server && item.tool
        ? pending.findIndex((entry) => entry.server === item.server && entry.tool === item.tool)
        : -1
      const id = pending.length ? pending.splice(match < 0 ? 0 : match, 1)[0].id : `${prefix}-${(counter += 1)}`
      if (pending.length) anonymous.set(key, pending)
      else anonymous.delete(key)
      return id
    }
    const id = `${prefix}-${(counter += 1)}`
    pending.push({ id, server: item.server, tool: item.tool })
    anonymous.set(key, pending)
    return id
  }

  function startCall(id, tool, label, touches, time, outsidePath, callKey, callName) {
    const call = { id, tool, label, touches, started: true }
    calls.set(id, call)
    out.push({ ...toolStart({ time, id, tool, label, touches, outsidePath, ...(ctx.trackCalls ? { callKey, callName } : {}) }), agent: parentKey })
  }

  function endCall(id, ok, time) {
    calls.delete(id)
    out.push({ ...toolEnd({ time, id, ok }), agent: parentKey })
  }

  function handleCommand(item, isComplete, time, failed) {
    const id = itemId(item, 'cmd', isComplete)
    const command = typeof item.command === 'string' ? item.command : ''
    if (!calls.has(id)) {
      const touches = commandTouch(ctx, command)
      const label = `$ ${shorten(command || 'command')}`
      startCall(id, 'shell', label, touches, time, undefined, command ? JSON.stringify([item.type, command]) : undefined, item.type)
    }
    if (isComplete) {
      const exitCode = item.exit_code
      let ok = !failed
      if (exitCode !== undefined && exitCode !== null && exitCode !== 0) ok = false
      else if (item.status === 'failed' || item.status === 'error') ok = false
      else if (item.error || looksFailed(item.output)) ok = false
      endCall(id, ok, time)
    }
  }

  function handleFileChange(item, isComplete, time, failed) {
    const id = itemId(item, 'file', isComplete)
    const changes = Array.isArray(item.changes) ? item.changes : []
    if (changes.length === 0 && (item.path || item.file)) {
      changes.push({ path: item.path || item.file, kind: item.kind ?? 'update' })
    }
    if (!calls.has(id) && !isComplete && changes.length === 0) return
    if (!calls.has(id)) {
      const touches = []
      let firstRel = null
      let firstRaw = null
      let outsidePath
      let tool = 'edit'
      for (const change of changes) {
        if (!change || typeof change !== 'object') continue
        const rawPath = change.path ?? change.file
        if (!rawPath) continue
        const changeTool = isWrite(change.kind) ? 'write' : 'edit'
        if (tool !== 'write' && changeTool === 'write') tool = 'write'
        const touched = fileTouch(ctx, rawPath, changeTool)
        touches.push(...touched.touches)
        if (!outsidePath && touched.outsidePath) outsidePath = touched.outsidePath
        if (firstRel === null) {
          firstRel = touched.relative
          firstRaw = rawPath
        }
      }
      const label = firstRaw ? labelFor(tool, firstRel, firstRaw) : 'edit file'
      startCall(id, tool, label, touches, time, outsidePath, changes.length ? JSON.stringify([item.type, changes]) : undefined, item.type)
    }
    if (isComplete) {
      const ok = !failed && item.status !== 'failed' && item.status !== 'error' && !item.error
      endCall(id, ok, time)
    }
  }

  function handleWebSearch(item, isComplete, time, failed) {
    const id = itemId(item, 'web', isComplete)
    const query = typeof item.query === 'string' ? item.query : ''
    if (!calls.has(id)) {
      const label = shorten(query || 'web search')
      startCall(id, 'web', label, [], time, undefined, query ? JSON.stringify([item.type, query]) : undefined, item.type)
    }
    if (isComplete) {
      const ok = !failed && item.status !== 'failed' && item.status !== 'error' && !item.error
      endCall(id, ok, time)
    }
  }

  function handleMcp(item, isComplete, time, failed) {
    const id = itemId(item, 'mcp', isComplete)
    if (!calls.has(id)) {
      const label = mcpLabelOf('mcp_call_tool', { server: item.server, tool: item.tool })
      startCall(id, 'mcp', label, [], time, undefined, JSON.stringify([item.type, item.server ?? '', item.tool ?? '']), item.type)
    }
    if (isComplete) {
      const ok = !failed && item.status !== 'failed' && item.status !== 'error' && !item.error
      endCall(id, ok, time)
    }
  }

  const reader = createLineReader((line, time) => {
    const json = parseJson(line)
    if (!json || typeof json !== 'object') return
    const type = json.type
    if (type === 'turn.started' || type === 'turn.completed') runOk = true
    else if (type === 'turn.failed' || type === 'error') runOk = false
    const item = json.item
    if (!item || typeof item !== 'object') return

    const isStart = type === 'item.started'
    const isComplete = type === 'item.completed' || type === 'item.failed'
    if (!isStart && !isComplete) return

    const failed = type === 'item.failed'
    const itemType = item.type
    if (itemType === 'command_execution') {
      handleCommand(item, isComplete, time, failed)
    } else if (itemType === 'file_change') {
      handleFileChange(item, isComplete, time, failed)
    } else if (itemType === 'web_search') {
      handleWebSearch(item, isComplete, time, failed)
    } else if (itemType === 'mcp_tool_call') {
      handleMcp(item, isComplete, time, failed)
    }
  })

  return {
    push(chunk, time) {
      out.length = 0
      reader.push(chunk, time)
      return [...out]
    },
    flush(time, status) {
      out.length = 0
      reader.flush(time)
      const ok = runOk && statusOk(status)
      for (const [id] of calls) {
        out.push({ ...toolEnd({ time, id, ok }), agent: parentKey })
      }
      calls.clear()
      anonymous.clear()
      return [...out]
    },
  }
}
