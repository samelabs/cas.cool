import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const styles = readFileSync('src/app/globals.css', 'utf8')
const rgb = (name: string) => {
  const hex = styles.match(new RegExp(`--color-${name}: #([0-9a-f]{6});`, 'i'))?.[1]
  if (!hex) throw Error(`Missing RGB token: ${name}`)
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
}

function contrast(a: number[], b: number[]) {
  const luminance = (rgb: number[]) => rgb.reduce((v, c, i) =>
    v + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0)
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

describe('social reading surfaces', () => {
  it('keeps primary text, muted copy and brand-ink labels legible', () => {
    for (const fg of ['ink', 'ink-muted', 'brand-ink']) {
      expect(contrast(rgb(fg), rgb('surface')), `${fg} on surface`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(rgb('brand-ink'), rgb('brand-tint')), 'brand-ink on brand-tint').toBeGreaterThanOrEqual(4.5)
  })

  it('keeps floating glass controls readable with opaque fallbacks and unified focus rules', () => {
    const alpha = Number(styles.match(/--glass-fill: (\d+)%;/)?.[1]) / 100
    expect(alpha).toBeGreaterThanOrEqual(0.6)
    expect(alpha).toBeLessThan(1)
    const darkest = rgb('surface').map(c => c * alpha)
    expect(contrast(rgb('ink'), darkest)).toBeGreaterThanOrEqual(4.5)
    expect(styles).toContain('prefers-reduced-transparency: reduce')
    expect(styles).toContain(':focus-visible')
  })
})
