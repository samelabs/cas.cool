// The site, favicon and install icons share one centered, stroked flask.
// Run from any directory: node scripts/brand/icons.mjs [--check]
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import sharp from 'sharp'

const root = fileURLToPath(new URL('../../', import.meta.url))
const mark = JSON.parse(await fs.readFile(path.join(root, 'src/lib/brand/flask.json'), 'utf8'))
const check = process.argv.includes('--check')
function paths() {
  return mark.paths.map(d => `    <path d="${d}"/>`).join('\n')
}
function svg({ rounded }) {
  // The flask fits within the central maskable safe circle on a full-bleed tile.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="${mark.viewBox}">
  <rect width="24" height="24"${rounded ? ' rx="5.3"' : ''} fill="${mark.color}"/>
  <g transform="translate(12 12) scale(.78) translate(-12 -12)" fill="none" stroke="#fff" stroke-width="${mark.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
${paths()}
  </g>
</svg>\n`
}
const appSvg = svg({ rounded: true })
const tileSvg = svg({ rounded: false })
async function png(source, size) {
  return sharp(Buffer.from(source), { density: 576 }).resize(size, size).png().toBuffer()
}
async function output(file, bytes) {
  const location = path.join(root, file)
  if (check) {
    if (!Buffer.from(bytes).equals(await fs.readFile(location))) {
      throw new Error(`Generated brand asset is out of date: ${file}`)
    }
  } else await fs.writeFile(location, bytes)
}
const sizes = [16, 32, 48]
const frames = await Promise.all(sizes.map(size => png(appSvg, size)))
const directory = Buffer.alloc(6 + 16 * sizes.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
frames.forEach((frame, i) => {
  const at = 6 + 16 * i
  directory[at] = directory[at + 1] = sizes[i]
  directory.writeUInt16LE(1, at + 4)
  directory.writeUInt16LE(32, at + 6)
  directory.writeUInt32LE(frame.length, at + 8)
  directory.writeUInt32LE(offset, at + 12)
  offset += frame.length
})
await output('src/app/icon.svg', appSvg)
await output('src/app/favicon.ico', Buffer.concat([directory, ...frames]))
await output('src/app/apple-icon.png', await png(tileSvg, 180))
await output('public/icon-192.png', await png(tileSvg, 192))
await output('public/icon-512.png', await png(tileSvg, 512))


// Reuse the approved Open Graph artwork (no logo in the source template).
// Only its central mark is vector-generated; layout, copy and typography are unchanged.
const ogMark = `<svg xmlns="http://www.w3.org/2000/svg" width="104" height="104" viewBox="${mark.viewBox}">
  <g fill="none" stroke="${mark.color}" stroke-width="${mark.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
${paths()}
  </g>
</svg>`
const og = await sharp(path.join(root, 'scripts/brand/og-default-template.png'))
  .composite([{ input: await png(ogMark, 104), left: 548, top: 178 }])
  .png().toBuffer()
await output('public/og-default.png', og)
