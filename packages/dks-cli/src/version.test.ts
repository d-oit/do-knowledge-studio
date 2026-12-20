/**
 * The CLI version reported in every envelope must track the package
 * manifest; this test is the automated pin the constant's comment used to
 * say did not exist (plan 264 #27).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLI_NAME, CLI_VERSION } from './version.js'

describe('version constants', () => {
  it('match the package manifest', () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'),
    ) as { name: string; version: string }
    expect(CLI_NAME).toBe(manifest.name)
    expect(CLI_VERSION).toBe(manifest.version)
  })
})
