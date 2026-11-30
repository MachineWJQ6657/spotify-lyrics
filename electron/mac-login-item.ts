/**
 * macOS: "开机启动" as a launch agent of the user.
 *
 * A login item made through the system's API starts the app as from Finder, without arguments, so the app could not
 * tell a start at login from any other and would open its main window. A launch agent names the program and its
 * arguments, as the Windows login item does: `--syllable-autostart` keeps the app in the menu bar with only the
 * desktop lyrics. It is one small file in ~/Library/LaunchAgents; macOS reads it at the next login.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const MAC_LOGIN_LABEL = 'studio.syllable.desktop.login'

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The agent's description: start this program with these arguments when the user logs in to the desktop. */
export function macLoginItemPlist(program: string, args: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${MAC_LOGIN_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${[program, ...args].map(value => `    <string>${escapeXml(value)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
`
}

export class MacLoginItem {
  private readonly file: string
  private readonly wanted: string

  /** `directory` is ~/Library/LaunchAgents; `program` the app's program file. */
  constructor(directory: string, program: string, args: readonly string[]) {
    this.file = path.join(directory, `${MAC_LOGIN_LABEL}.plist`)
    this.wanted = macLoginItemPlist(program, args)
  }

  private read(): string | null {
    try { return readFileSync(this.file, 'utf8') } catch { return null }
  }

  /** Whether the app starts at login. An agent left by a copy of the app in another place counts too. */
  enabled(): boolean { return this.read() !== null }

  set(enabled: boolean) {
    if (!enabled) { rmSync(this.file, { force: true }); return }
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(this.file, this.wanted)
  }

  /** Called at each start: an agent written by a copy in another place is pointed at this one. */
  refresh() {
    const current = this.read()
    if (current !== null && current !== this.wanted && existsSync(path.dirname(this.file))) writeFileSync(this.file, this.wanted)
  }
}
