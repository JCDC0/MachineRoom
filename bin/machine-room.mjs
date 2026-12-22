#!/usr/bin/env node
import { statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { emitKeypressEvents } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { ALL_CHECKS_PASSED, NEXT_STEP, checksPassedLine, openBrowser, runDoctorWithProject, upBlock } from '../server/doctor.js'
import { createBridge, VITE_PORT } from '../server/index.js'
import { createPairingVerifier, PAIRING_VALUE_MAX, PAIRING_VALUE_MIN } from '../server/owner-auth.js'

const USAGE = [
  'Usage: machine-room [options]',
  '       machine-room up [options]',
  '       machine-room doctor [FOLDER] [options]',
  '',
  'Commands:',
  '  up                  run the doctor checks, then serve the room with the lane and session sources on',
  '  doctor              check the folder, the project files, git, the runs folder and the lane programs',
  '',
  'Options:',
  '  --root <folder>     project folder (PROJECT_ROOT)',
  '  --port <n>          port to listen on (PORT)',
  '  --dist <folder>     built viewer folder (default: dist beside bin)',
  '  --lanes             show lane runs live from the run-lane logs (MACHINEROOM_LANES=1)',
  '  --sessions          show Claude Code, OpenCode, Antigravity and Hermes sessions live (MACHINEROOM_SESSIONS=1)',
  '  --no-sessions       keep the session source off when up runs it by default',
  '  --no-open           keep up from opening the browser',
  '  --open              open the room in the default browser',
  '  --help              show this help',
].join('\n')

const OPTION_NAMES = {
  '--root': 'projectRoot',
  '--port': 'port',
  '--dist': 'dist',
}

const DOCTOR_OPTION_NAMES = {
  '--root': 'projectRoot',
  '--dist': 'dist',
}

const FLAGS = {
  '--lanes': 'lanes',
  '--sessions': 'sessions',
  '--no-sessions': 'noSessions',
  '--no-open': 'noOpen',
  '--open': 'open',
}

const SOME_CHECKS_FAILED = 'Some checks failed. The room opens anyway.'

function parseArgs(argv, names = OPTION_NAMES, { folder = false } = {}) {
  const options = { help: false }
  let firstFolder
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    const equals = arg.indexOf('=')
    const flag = equals === -1 ? arg : arg.slice(0, equals)
    if (Object.hasOwn(FLAGS, flag)) {
      options[FLAGS[flag]] = true
      continue
    }
    if (!Object.hasOwn(names, flag)) {
      if (folder && !arg.startsWith('-')) {
        if (firstFolder !== undefined) throw new Error(`Unknown option ${arg}.`)
        firstFolder = arg
        continue
      }
      throw new Error(`Unknown option ${flag}.`)
    }
    let value
    if (equals === -1) {
      index += 1
      value = argv[index]
      const nextFlag = value?.split('=', 1)[0]
      if (nextFlag === '--help' || nextFlag === '-h' || Object.hasOwn(FLAGS, nextFlag) || Object.hasOwn(OPTION_NAMES, nextFlag)) {
        throw new Error(`Missing a value for ${flag}.`)
      }
    } else {
      value = arg.slice(equals + 1)
    }
    if (value === undefined || value === '') throw new Error(`Missing a value for ${flag}.`)
    options[names[flag]] = value
  }
  if (firstFolder !== undefined) {
    if (options.projectRoot !== undefined) {
      const error = new Error('Give the project folder once, as FOLDER or --root FOLDER.')
      error.usage = false
      throw error
    }
    options.projectRoot = firstFolder
  }
  return options
}

function hasIndex(folder) {
  try {
    return statSync(join(folder, 'index.html')).isFile()
  } catch {
    return false
  }
}

function prepare(options) {
  if (options.port !== undefined) {
    const port = Number(options.port)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      console.error('The port must be a whole number from 0 to 65535.')
      process.exit(1)
    }
    options.port = port
  }

  const binDir = dirname(fileURLToPath(import.meta.url))
  const dist = resolve(options.dist ?? join(binDir, '..', 'dist'))

  if (!hasIndex(dist)) {
    console.error(`Build the viewer first with npm run build. Run it in ${resolve(binDir, '..')}.`)
    process.exit(1)
  }

  return dist
}

function sessionsOption(options) {
  if (options.noSessions === true) return false
  return options.sessions === true ? true : undefined
}

function readPairingVerifier() {
  const { stdin: input, stdout: output } = process
  if (!input.isTTY || !output.isTTY) return undefined

  return new Promise((done) => {
    const prompt = 'Pairing value for owner controls (Enter to skip): '
    const characters = []
    let overflow = 0
    const wasRaw = input.isRaw

    function finish(verifier) {
      characters.length = 0
      input.off('keypress', onKey)
      input.off('end', finish)
      input.setRawMode(wasRaw)
      input.pause()
      done(verifier)
    }

    function onKey(character, key) {
      if (key.ctrl && (key.name === 'c' || key.name === 'd')) {
        output.write('\n')
        finish()
        if (key.name === 'c') process.exit(130)
      } else if (key.name === 'return' || key.name === 'enter') {
        output.write('\n')
        const verifier = overflow ? undefined : createPairingVerifier(characters.join(''))
        if (verifier || characters.length === 0) {
          finish(verifier)
          return
        }
        characters.length = 0
        overflow = 0
        output.write(`Use ${PAIRING_VALUE_MIN} to ${PAIRING_VALUE_MAX} characters.\n${prompt}`)
      } else if (key.name === 'backspace') {
        if (overflow) overflow -= 1
        else if (characters.length) {
          characters.pop()
          output.write('\b \b')
        }
      } else if (character && !key.ctrl && !key.meta && /^[^\p{Cc}\p{Cs}]$/u.test(character)) {
        if (characters.length >= PAIRING_VALUE_MAX) overflow += 1
        else {
          characters.push(character)
          output.write('*')
        }
      }
    }

    input.setRawMode(true)
    emitKeypressEvents(input)
    input.on('keypress', onKey)
    input.once('end', finish)
    output.write(prompt)
    input.resume()
  })
}

async function startRoom(options, dist, { block = false } = {}) {
  const verifyPairing = Number(options.port ?? process.env.PORT) === VITE_PORT ? undefined : await readPairingVerifier()
  let bridge
  let info
  let currentRoot = options.projectRoot
  let switching
  let stopping = false

  async function startOn(root, port, initialTree, projectSwitchError) {
    const candidate = createBridge({
      projectRoot: root,
      port,
      staticDir: dist,
      lanesSource: options.lanes === true,
      sessionsSource: sessionsOption(options),
      verifyPairing,
      initialTree,
      projectSwitchError,
      onOpenProject,
    })
    try {
      const nextInfo = await candidate.start()
      bridge = candidate
      info = nextInfo
    } catch (error) {
      await candidate.stop()
      throw error
    }
  }

  async function onOpenProject(newPath) {
    if (switching || stopping) throw new Error('The room is already switching projects or stopping.')
    switching = openProject(newPath)
    try {
      await switching
    } finally {
      switching = undefined
    }
  }

  async function openProject(newPath) {
    await bridge.stop()
    if (stopping) throw new Error('The room is stopping.')
    const port = info.port
    try {
      await startOn(newPath, port)
      currentRoot = newPath
    } catch (error) {
      console.error(`machine-room could not open ${newPath}: ${error.message}`)
      const message = String(error?.message ?? '').trim() || 'Could not open that folder.'
      const switchError = { path: newPath, message, at: Date.now() }
      try {
        if (!stopping) {
          await startOn(currentRoot, port, undefined, switchError)
          console.log(`MachineRoom stayed on ${currentRoot}.`)
        }
      } catch (again) {
        console.error(`machine-room could not restart: ${again.message}`)
      }
      throw error
    }
    const newUrl = `http://127.0.0.1:${info.port}/?live&bridge=http://127.0.0.1:${info.port}`
    console.log(`MachineRoom moved to ${newPath}.`)
    console.log(`machine-room: open ${newUrl}`)
  }

  try {
    await startOn(currentRoot, options.port, options.initialTree)
  } catch (error) {
    console.error(`machine-room could not start: ${error.message}`)
    process.exit(1)
  }

  const url = `http://127.0.0.1:${info.port}/?live&bridge=http://127.0.0.1:${info.port}`
  if (block) {
    for (const line of upBlock(url, { pid: process.pid, port: info.port })) console.log(line)
  } else {
    console.log(`machine-room: open ${url}`)
  }

  if (options.open) {
    openBrowser(url)
  }

  async function shutdown() {
    if (stopping) return
    stopping = true
    try {
      await switching?.catch(() => {})
      await bridge.stop()
      process.exit(0)
    } catch (error) {
      console.error(`machine-room could not stop: ${error.message}`)
      process.exit(1)
    }
  }

  process.on('SIGINT', () => {
    shutdown()
  })
  process.on('SIGTERM', () => {
    shutdown()
  })
}

async function serve(options) {
  const dist = prepare(options)
  await startRoom(options, dist, { block: false })
}

async function up(options) {
  const dist = prepare(options)
  options.dist = dist
  if (options.noOpen === true) options.open = false
  options.lanes = true
  options.sessions = options.noSessions !== true
  const result = await runDoctorWithProject(options)
  for (const line of result.lines) console.log(line)
  if (!result.folderOk) process.exit(1)
  if (result.exitCode !== 0) console.log(SOME_CHECKS_FAILED)
  else console.log(ALL_CHECKS_PASSED)
  options.initialTree = result.tree ?? undefined
  await startRoom(options, dist, { block: true })
}

const argv = process.argv.slice(2)
const command = argv[0] === 'doctor' || argv[0] === 'up' ? argv[0] : 'serve'

const names = command === 'doctor' ? DOCTOR_OPTION_NAMES : OPTION_NAMES

let options
try {
  options = parseArgs(command === 'serve' ? argv : argv.slice(1), names, { folder: command === 'doctor' })
} catch (error) {
  console.error(error.message)
  if (error.usage !== false) console.error(USAGE)
  process.exit(1)
}

if (options.help) {
  console.log(USAGE)
  process.exit(0)
}

if (command === 'doctor') {
  const result = await runDoctorWithProject(options)
  for (const line of result.lines) console.log(line)
  if (result.exitCode === 0) {
    console.log(NEXT_STEP)
    console.log(checksPassedLine(result.warnings))
  }
  process.exitCode = result.exitCode
} else if (command === 'up') {
  await up(options)
} else {
  await serve(options)
}
