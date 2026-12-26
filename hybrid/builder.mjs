// Opt-in packaging. The regular release pipeline remains JavaScript-only.
import { readFileSync } from 'node:fs'
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const config = {
  ...manifest.build,
  extraResources: [{ from: 'hybrid/traces-index', to: 'traces-index' }],
}
process.stdout.write(JSON.stringify(config))
