#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function assertReleaseVersion(readFile) {
  const version = readFile('VERSION').trim()
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('VERSION must be the approved major.minor.patch version')
  }
  const lock = JSON.parse(readFile('package-lock.json'))
  const expected = {
    'src/lib/version.ts': /^export const VERSION = ['"]([^'"]+)['"]\s*$/m.exec(readFile('src/lib/version.ts'))?.[1],
    'package.json': JSON.parse(readFile('package.json')).version,
    'package-lock.json': lock.version,
    'package-lock.json packages[""]': lock.packages?.['']?.version,
    'CHANGELOG.md latest release': /^## \[([^\]]+)\]/m.exec(readFile('CHANGELOG.md'))?.[1],
  }
  for (const [file, actual] of Object.entries(expected)) {
    if (actual !== version) throw new Error(`${file}: expected ${version}, found ${actual ?? 'missing'}`)
  }
  return version
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const version = assertReleaseVersion((file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
    console.log(`Release version verified: ${version}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
