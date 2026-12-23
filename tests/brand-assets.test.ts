import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FlaskIcon } from '../src/components/icons'
import { describe, expect, it } from 'vitest'
import mark from '../src/lib/brand/flask.json'

describe('flask icon delivery', () => {
  it('ships the UI vector and distinct native favicon frames', async () => {
    const svg = await readFile('src/app/icon.svg', 'utf8')
    const outline = renderToStaticMarkup(createElement(FlaskIcon))
    for (const [markup, stroke] of [[svg, '#fff'], [outline, 'currentColor']]) {
      expect(markup).toContain(`viewBox="${mark.viewBox}"`)
      expect(markup).toContain(`stroke-width="${mark.strokeWidth}"`)
      expect(markup).toContain(`stroke="${stroke}"`)
      for (const d of mark.paths) expect(markup).toContain(`d="${d}"`)
    }
    expect(svg).toContain(`fill="${mark.color}"`)
    expect(await readFile('src/app/globals.css', 'utf8')).toContain(`--color-brand: ${mark.color};`)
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


describe('Open Graph brand artwork', () => {
  it('renders the same outline without altering the surrounding card', async () => {
    const [card, template] = await Promise.all(
      ['public/og-default.png', 'scripts/brand/og-default-template.png'].map(file =>
        sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
      ),
    )
    expect([card.info.width, card.info.height]).toEqual([1200, 630])
    expect([template.info.width, template.info.height]).toEqual([1200, 630])
    const outline = renderToStaticMarkup(createElement(FlaskIcon, {
      width: 104, height: 104, stroke: mark.color, xmlns: 'http://www.w3.org/2000/svg',
    }))
    const expected = await sharp(Buffer.from(outline), { density: 576 }).resize(104, 104)
      .ensureAlpha().raw().toBuffer()
    const size = 104, left = 548, top = 178
    let outsideChanges = 0, expectedStroke = 0, actualStroke = 0, disagreement = 0
    for (let y = 0; y < 630; y++) for (let x = 0; x < 1200; x++) {
      const i = (y * 1200 + x) * 4
      if (x < left || x >= left + size || y < top || y >= top + size) {
        if (card.data[i] !== template.data[i] || card.data[i + 1] !== template.data[i + 1] ||
          card.data[i + 2] !== template.data[i + 2] || card.data[i + 3] !== template.data[i + 3]) outsideChanges++
        continue
      }
      // Solid portions of the mark are unambiguous even with minor rasterizer
      // antialiasing differences across build platforms.
      const stroke = expected[((y - top) * size + x - left) * 4 + 3] >= 128
      const green = card.data[i] < 125 && card.data[i + 1] < 220 && card.data[i + 2] < 190
      expect(template.data[i]).toBe(236)
      if (stroke) expectedStroke++
      if (green) actualStroke++
      if (stroke !== green) disagreement++
    }
    expect(outsideChanges).toBe(0)
    expect(actualStroke).toBeGreaterThan(1000)
    expect(disagreement / expectedStroke).toBeLessThan(.02)
  })
})
