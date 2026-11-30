/**
 * Where a newer Syllable is found, and how the list of a release is read. Nothing here belongs to one system.
 *
 * A release on GitHub carries the packages and the list electron-builder writes beside them (`latest-mac.yml` for
 * macOS, `latest.yml` for Windows): the version, and each package's name, size and SHA-512. The app asks for the list
 * of the latest release, and when its version is higher than its own, fetches the package for its system from the
 * release tagged `v<version>`.
 */

export const UPDATE_REPOSITORY = { owner: 'MachineWJQ6657', repo: 'spotify-lyrics' } as const

export interface UpdateFile { name: string; sha512: string; size: number }
export interface UpdateManifest { version: string; files: UpdateFile[] }

/** The list's name for a system, or null where no list is published for it. */
export function manifestName(platform: NodeJS.Platform): string | null {
  return platform === 'darwin' ? 'latest-mac.yml' : platform === 'win32' ? 'latest.yml' : null
}

/** The address of the latest release's list. */
export function manifestUrl(platform: NodeJS.Platform): string | null {
  const name = manifestName(platform)
  return name && `https://github.com/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/latest/download/${name}`
}

/** The address of one file of the release of a version. */
export function releaseFileUrl(version: string, name: string): string {
  return `https://github.com/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/download/v${version}/${encodeURIComponent(name)}`
}

const VERSION = /^\d+(?:\.\d+){0,3}$/
const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, '$2')

/**
 * Reads the list. Only what electron-builder writes is understood: `version:` at the start of a line, and under
 * `files:` one entry per package with `url`, `sha512` and `size`. Anything else in it is passed over; a list
 * without a plain version, or with an entry that lacks a part, is refused as a whole.
 */
export function parseUpdateManifest(text: string): UpdateManifest | null {
  let version = ''
  const files: Partial<UpdateFile>[] = []
  let inFiles = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inFiles = /^files:\s*$/.test(line)
      const top = /^version:\s*(.+)$/.exec(line)
      if (top) version = unquote(top[1])
      continue
    }
    if (!inFiles) continue
    const entry = /^\s+(-\s+)?(url|sha512|size):\s*(.+)$/.exec(line)
    if (!entry) continue
    if (entry[1]) files.push({})
    const file = files.at(-1)
    if (!file) return null
    if (entry[2] === 'url') file.name = unquote(entry[3])
    else if (entry[2] === 'sha512') file.sha512 = unquote(entry[3])
    else file.size = Number(unquote(entry[3]))
  }
  if (!VERSION.test(version)) return null
  const complete: UpdateFile[] = []
  for (const file of files) {
    // A name is a file of the release itself: no folder, no address of its own.
    if (!file.name || !/^[\w.+-]+$/.test(file.name) || !file.sha512 || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)
      || !Number.isSafeInteger(file.size) || file.size! <= 0) return null
    complete.push(file as UpdateFile)
  }
  return { version, files: complete }
}

/** Below zero when `a` is the older version, above when it is the newer, zero when they are the same. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number), right = b.split('.').map(Number)
  for (let at = 0; at < Math.max(left.length, right.length); at += 1) {
    const difference = (left[at] || 0) - (right[at] || 0)
    if (difference) return difference
  }
  return 0
}

/**
 * The package an installed app replaces itself with: on macOS the zip of the app for the processor, on Windows the
 * installer. The names are the ones package.json gives the packages (`artifactName`).
 */
export function updateFileFor(manifest: UpdateManifest, platform: NodeJS.Platform, arch: string): UpdateFile | null {
  const wanted = platform === 'darwin' ? `-mac-${arch}.zip` : platform === 'win32' ? '-Setup.exe' : null
  return wanted ? manifest.files.find(file => file.name.endsWith(wanted)) ?? null : null
}
