import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import mark from '../src/lib/brand/flask.json'

describe('flask icon delivery', () => {
  it('ships the UI vector and distinct native favicon frames', async () => {
    const svg = await readFile('src/app/icon.svg', 'utf8')
    for (const d of mark.paths) expect(svg).toContain(`d="${d}"`)
    const ico = await readFile('src/app/favicon.ico')
    expect(ico.readUInt16LE(2)).toBe(1)
    expect(ico.readUInt16LE(4)).toBe(3)
    for (const [i, size] of [16, 32, 48].entries()) {
      const at = 6 + i * 16
      const offset = ico.readUInt32LE(at + 12)
      const entry = ico.subarray(offset, offset + ico.readUInt32LE(at + 8))
      const frame = await sharp(entry).metadata()
      expect([ico[at], ico[at + 1], frame.width, frame.height]).toEqual([size, size, size, size])
    }
  })

  it.each([['src/app/apple-icon.png', 180], ['public/icon-192.png', 192], ['public/icon-512.png', 512]] as const)(
    '%s keeps its full flask centered and inside the maskable safe area', async (file, size) => {
      const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      expect([info.width, info.height]).toEqual([size, size])
      let x0: number = size, y0: number = size, x1 = -1, y1 = -1, radius = 0
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const at = (y * size + x) * 4
        if (data[at] < 215 || data[at + 1] < 215 || data[at + 2] < 215) continue
        x0 = Math.min(x0, x); x1 = Math.max(x1, x)
        y0 = Math.min(y0, y); y1 = Math.max(y1, y)
        radius = Math.max(radius, Math.hypot(x + .5 - size / 2, y + .5 - size / 2))
      }
      expect(x1 - x0).toBeGreaterThan(size * .5)
      expect(y1 - y0).toBeGreaterThan(size * .6)
      expect(Math.abs((x0 + x1 + 1) / 2 - size / 2)).toBeLessThan(size * .025)
      expect(Math.abs((y0 + y1 + 1) / 2 - size / 2)).toBeLessThan(size * .025)
      expect(radius).toBeLessThan(size * .4)
    },
  )
})
