import { nodeVersionLine } from '../server/node-version.js'

const line = nodeVersionLine()
if (!line.ok) {
  console.error(line.text)
  process.exit(1)
}
