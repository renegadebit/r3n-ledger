// Generates the app icons from resources/r3n-ledger-icon.png (the 1254px master).
//   npx electron scripts/make-icons.cjs
// Writes:
//   resources/icon.png  512x512, used by electron-builder and as the window icon
//   resources/icon.ico  16–256px, PNG-compressed entries, for the Windows installer and exe
// Runs as an Electron main process because nativeImage is only available there.
const { app, nativeImage } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const dir = join(__dirname, '..', 'resources')
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

function png(image, size) {
  return image.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

/** An ICO file whose entries are PNGs (supported since Windows Vista). */
function ico(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(entries.length, 4)
  const directory = Buffer.alloc(16 * entries.length)
  let offset = 6 + directory.length
  entries.forEach(({ size, data }, i) => {
    const at = i * 16
    directory.writeUInt8(size >= 256 ? 0 : size, at) // 0 means 256
    directory.writeUInt8(size >= 256 ? 0 : size, at + 1)
    directory.writeUInt8(0, at + 2) // palette colours
    directory.writeUInt8(0, at + 3) // reserved
    directory.writeUInt16LE(1, at + 4) // colour planes
    directory.writeUInt16LE(32, at + 6) // bits per pixel
    directory.writeUInt32LE(data.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, directory, ...entries.map((e) => e.data)])
}

app.whenReady().then(() => {
  const master = nativeImage.createFromPath(join(dir, 'r3n-ledger-icon.png'))
  if (master.isEmpty()) {
    console.error('Could not read resources/r3n-ledger-icon.png')
    app.exit(1)
    return
  }
  writeFileSync(join(dir, 'icon.png'), png(master, 512))
  writeFileSync(join(dir, 'icon.ico'), ico(ICO_SIZES.map((size) => ({ size, data: png(master, size) }))))
  console.log('Wrote resources/icon.png and resources/icon.ico')
  app.exit(0)
})
