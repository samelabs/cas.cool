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
  it('keeps metadata, links and primary action labels legible', () => {
    for (const bg of ['surface', 'surface-hover']) {
      for (const fg of ['ink', 'ink-muted', 'ink-faint', 'brand-ink']) {
        expect(contrast(rgb(fg), rgb(bg)), fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('keeps navigation icons and reply prompts visible over the darkest underlying photo', () => {
    const alpha = Number(styles.match(/--glass-fill: (\d+)%;/)?.[1]) / 100
    expect(alpha).toBeLessThan(1)
    const darkest = rgb('surface').map(c => c * alpha)
    expect(contrast(rgb('brand-ink'), darkest)).toBeGreaterThanOrEqual(3)
    expect(contrast(rgb('ink-muted'), darkest)).toBeGreaterThanOrEqual(4.5)
  })
})
