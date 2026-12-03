// Serves one folder's files on 127.0.0.1, for rehearsing an update without publishing anything:
//   node scripts/qa/serve-folder.mjs <folder> <port>
// A test instance started with --syllable-update-feed=http://127.0.0.1:<port>/ reads its release list and its
// package from here. Each request is printed, so that the run shows what the app asked for.
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const [folder, port] = [path.resolve(process.argv[2] ?? '.'), Number(process.argv[3] ?? 8765)]
createServer((request, response) => {
  const name = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname).replace(/^\/+/, '')
  const file = path.join(folder, name)
  let size = -1
  // Only a file of the folder itself: no folders below it, nothing outside it.
  if (name && !/[\\/]/.test(name)) { try { const found = statSync(file); if (found.isFile()) size = found.size } catch { /* answered below */ } }
  console.log(`${new Date().toISOString()} ${request.method} /${name} -> ${size < 0 ? 404 : `200 (${size} bytes)`}`)
  if (size < 0) { response.writeHead(404).end(); return }
  response.writeHead(200, { 'content-length': size, 'content-type': 'application/octet-stream' })
  createReadStream(file).pipe(response)
}).listen(port, '127.0.0.1', () => console.log(`serving ${folder} on http://127.0.0.1:${port}/`))
