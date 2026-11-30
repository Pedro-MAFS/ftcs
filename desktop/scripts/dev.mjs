// electron-vite closes its renderer dev server when the Electron process exits.
// Restart the pair when the settings page requests a workspace change.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../node_modules/electron-vite/bin/electron-vite.js', import.meta.url))
const args = ['dev', ...process.argv.slice(2)]
const env = { ...process.env, FTCS_DEV_RESTART_CODE: '75' }
let restarting = false
for (;;) {
  const options = [...args]
  if (restarting) {
    if (!options.includes('--')) options.push('--')
    options.push('--ftcs-workspace-restart')
  }
  const child = spawn(process.execPath, [cli, ...options], { stdio: 'inherit', env })
  const [code] = await once(child, 'exit')
  if (code !== 75) {
    process.exitCode = code ?? 1
    break
  }
  restarting = true
}
