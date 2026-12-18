/**
 * Shared bundle-loader contract (issue #1399, plan 269): ONE fixture suite
 * driving BOTH Node consumers of the single `FsPort` implementation —
 *
 *   1. the `dks` CLI (`resolveBundlePath` → `loadBundle` over `nodeFsPort`), and
 *   2. the MCP adapter (`loadBundle`, which imports the same `nodeFsPort`
 *      from `dks-cli/fs-port` since plan 269).
 *
 * The suite is parameterized over the consumers and covers the scenarios the
 * consolidation must keep identical: a valid bundle (directory and zip),
 * missing files, traversal entries (`../`, absolute, percent-encoded),
 * symlink escapes, and platform-specific paths (Windows-style separators on
 * POSIX). Every scenario pins fixed expectations, and a closing block loads
 * the same fixtures through both consumers in this one process and asserts
 * the results are deeply equal — the duplication this removes (plan 264
 * finding 16) could drift silently; these tests turn drift into failures.
 *
 * Follows `tests/mcp-cli-parity.test.ts`: both adapter modules are imported
 * directly and driven against real tmpdir fixtures. The `dks-cli/fs-port`
 * import inside dks-mcp's bundle reader resolves to source through the root
 * vitest alias, so this suite never depends on the packages' build output.
 */
import { rmSync } from 'node:fs'
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LoadedBundle } from 'dks-core'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { loadBundle as loadBundleViaCli, resolveBundlePath } from '../packages/dks-cli/src/bundle.js'
import { nodeFsPort } from '../packages/dks-cli/src/fs-port.js'
import { loadBundle as loadBundleViaMcp } from '../packages/dks-mcp/src/bundle-reader.js'

/** One consumer's public bundle-loading entry point plus its path policy. */
interface BundleLoaderConsumer {
  /** Consumer name used in test titles. */
  readonly name: string
  /** Loads a bundle (zip or directory) exactly as the consumer's entry point does. */
  readonly load: (target: string) => Promise<LoadedBundle>
  /** Pattern every rejection of a Windows-separator path must match. */
  readonly windowsPathRejection: RegExp
}

/**
 * The two consumers. The CLI resolves and validates argv paths first (so a
 * Windows-separator path is a usage error); MCP takes the path as given and
 * fails on the filesystem itself (ENOENT). Both must fail closed.
 */
const CONSUMERS: BundleLoaderConsumer[] = [
  {
    name: 'dks CLI',
    // Async so a synchronous validation rejection (usage errors from
    // resolveBundlePath) surfaces as a rejected promise like every other
    // failure, not as a throw from the call itself.
    load: async (target) => loadBundleViaCli(nodeFsPort, resolveBundlePath(target, new Map<string, string>())),
    windowsPathRejection: /backslash/,
  },
  {
    name: 'dks-mcp',
    load: loadBundleViaMcp,
    windowsPathRejection: /ENOENT|no such file/i,
  },
]

/** Temporary roots created during the suite. */
const tempRoots: string[] = []

afterEach(() => {
  while (tempRoots.length) {
    const dir = tempRoots.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

/** Reserved index doc declaring the bundle format version. */
const INDEX = `---\nokf_version: '0.2'\n---\n\n# Index\n`
/** Reserved log file, ignored by the loader. */
const LOG = `# Log\n`

/** Concept reviewed by a human, with claims, sources, and a related link. */
const ALPHA = `---
type: Project
title: Alpha Project
description: First project
tags:
  - research
  - alpha
sources:
  - id: src-1
    resource: https://example.com/alpha
    title: Alpha paper
    author: human:ada
verified:
  by: human:ada
  at: '2026-01-02T00:00:00.000Z'
---

Body text about alpha.

# Claims

- Alpha scales linearly[^src-1]
- Alpha is cheap

[^src-1]: Alpha paper

# Related

* [Beta](/concepts/beta)
* [Ghost](/concepts/ghost)
`

/** Machine-confirmed concept with no claims. */
const BETA = `---
type: Concept
title: Beta
verified:
  - by: process:do-knowledge-studio/0.2.0
---

Beta body.
`

/** Marker written ONLY outside the bundle; must never surface in a concept. */
const OUTSIDE_MARKER = 'TOP SECRET outside payload'

/** Directory (inside the fixture root) every bundle-loading scenario targets. */
const BUNDLE_DIR = 'bundle'

/** A file, a directory, or a symlink in a fixture tree. */
type FixtureEntry =
  | { name: string; kind: 'file'; content: string }
  | { name: string; kind: 'dir'; children: FixtureEntry[] }
  | { name: string; kind: 'symlink'; target: string }

/** A valid two-concept bundle directory. */
const VALID_TREE: FixtureEntry[] = [
  { name: BUNDLE_DIR, kind: 'dir', children: [
    { name: 'index.md', kind: 'file', content: INDEX },
    { name: 'log.md', kind: 'file', content: LOG },
    { name: 'concepts', kind: 'dir', children: [
      { name: 'alpha.md', kind: 'file', content: ALPHA },
      { name: 'beta.md', kind: 'file', content: BETA },
    ] },
  ] },
]

/**
 * A bundle whose `concepts/` holds a file symlink escaping the bundle and
 * whose root holds a directory symlink escaping it — next to the real
 * targets, outside the bundle root, so a following walk would leak them.
 */
const SYMLINK_ESCAPE_TREE: FixtureEntry[] = [
  { name: 'outside-secret.md', kind: 'file', content: OUTSIDE_MARKER },
  { name: 'outside-dir', kind: 'dir', children: [
    { name: 'nested.md', kind: 'file', content: BETA },
  ] },
  { name: BUNDLE_DIR, kind: 'dir', children: [
    { name: 'index.md', kind: 'file', content: INDEX },
    { name: 'concepts', kind: 'dir', children: [
      { name: 'alpha.md', kind: 'file', content: ALPHA },
      { name: 'escape.md', kind: 'symlink', target: '../../outside-secret.md' },
    ] },
    { name: 'linked-dir', kind: 'symlink', target: '../outside-dir' },
  ] },
]

/** Studio exports prefix every entry with this directory. */
const ZIP_PREFIX = 'okf-bundle/'

/** Valid zip payload: the same bundle as `VALID_TREE`, archived. */
const VALID_ZIP_ENTRIES: Record<string, string> = {
  'index.md': INDEX,
  'log.md': LOG,
  'concepts/alpha.md': ALPHA,
  'concepts/beta.md': BETA,
}

/**
 * Zip payload with traversal attempts next to the valid entries: a parent
 * traversal, an absolute path, and a percent-encoded traversal. Zip entry
 * names never reach `node:fs` (archives are read fully into memory), so the
 * unsafe names are data — the pin is that they are skipped or kept as inert
 * literal names, never resolved.
 */
const TRAVERSAL_ZIP_ENTRIES: Record<string, string> = {
  ...VALID_ZIP_ENTRIES,
  '../evil.md': ALPHA,
  '/absolute.md': ALPHA,
  '..%2Fencoded.md': ALPHA,
}

/** Concept ids a clean two-concept bundle must produce. */
const VALID_IDS = ['concepts/alpha', 'concepts/beta']

/** Writes one fixture tree under `root` (relative symlink targets included). */
const writeFixtureTree = async (root: string, entries: FixtureEntry[]): Promise<void> => {
  await mkdir(root, { recursive: true })
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.kind === 'dir') {
      await writeFixtureTree(path, entry.children)
    } else if (entry.kind === 'symlink') {
      await symlink(entry.target, path)
    } else {
      await writeFile(path, entry.content, 'utf8')
    }
  }
}

/** Creates a fresh temp root with the fixture tree, registered for cleanup. */
const withFixtureTree = async (tree: FixtureEntry[]): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), 'dks-fs-contract-'))
  tempRoots.push(root)
  await writeFixtureTree(root, tree)
  return root
}

/** Zips entries under the studio `okf-bundle/` prefix. */
const zipOf = (entries: Record<string, string>): Uint8Array => {
  const prefixed: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(entries)) {
    prefixed[`${ZIP_PREFIX}${name}`] = strToU8(content)
  }
  return zipSync(prefixed)
}

/** Ids of a loaded bundle, in bundle order. */
const idsOf = (loaded: LoadedBundle): string[] => loaded.concepts.map((concept) => concept.id)

describe.each(CONSUMERS)('$name bundle loader', (consumer) => {
  it('loads a valid directory bundle', async () => {
    const root = await withFixtureTree(VALID_TREE)
    const loaded = await consumer.load(join(root, BUNDLE_DIR))

    expect(loaded.warnings).toEqual([])
    expect(idsOf(loaded)).toEqual(VALID_IDS)
    const alpha = loaded.concepts.find((concept) => concept.id === 'concepts/alpha')
    expect(alpha?.name).toBe('Alpha Project')
    expect(alpha?.trustTier).toBe('human-reviewed')
    expect(alpha?.claims).toHaveLength(2)
    expect(alpha?.claims[0]).toMatchObject({
      statement: 'Alpha scales linearly',
      source: 'https://example.com/alpha',
      evidence: 'Alpha paper',
    })
    expect(alpha?.relatedIds).toEqual(['concepts/beta', 'concepts/ghost'])
  })

  it('loads the same bundle from a zip archive', async () => {
    const root = await withFixtureTree(VALID_TREE)
    const zipPath = join(root, 'bundle.zip')
    await writeFile(zipPath, zipOf(VALID_ZIP_ENTRIES))

    const loaded = await consumer.load(zipPath)
    expect(loaded.warnings).toEqual([])
    expect(idsOf(loaded)).toEqual(VALID_IDS)
  })

  it('rejects a missing bundle path', async () => {
    const root = await withFixtureTree(VALID_TREE)
    await expect(consumer.load(join(root, 'absent'))).rejects.toThrow(/ENOENT|no such file/i)
  })

  it('skips traversal entries in a zip (../, absolute, percent-encoded)', async () => {
    const root = await withFixtureTree(VALID_TREE)
    const zipPath = join(root, 'traversal.zip')
    await writeFile(zipPath, zipOf(TRAVERSAL_ZIP_ENTRIES))

    const loaded = await consumer.load(zipPath)
    // `../evil.md` and `/absolute.md` are refused by the core path guard;
    // the percent-encoded name is never decoded and, starting with a dot,
    // is also dropped as tooling metadata. Every traversal-shaped entry is
    // refused: only the legitimate entries survive.
    expect(idsOf(loaded)).toEqual(VALID_IDS)
    expect(loaded.warnings).toEqual([])
  })

  it('never follows symlinks out of the bundle', async () => {
    const root = await withFixtureTree(SYMLINK_ESCAPE_TREE)
    const loaded = await consumer.load(join(root, BUNDLE_DIR))

    // The file symlink and the directory symlink are invisible to the walk:
    // only the real concept is loaded, nothing outside is read (a port that
    // followed symlinks would read the outside file and surface it as a
    // skipped-entry warning), and no outside content surfaces anywhere.
    expect(idsOf(loaded)).toEqual(['concepts/alpha'])
    expect(loaded.warnings).toEqual([])
    for (const concept of loaded.concepts) {
      expect(concept.content).not.toContain(OUTSIDE_MARKER)
    }
  })

  it('rejects Windows-style separator paths (fail-closed)', async () => {
    const root = await withFixtureTree(VALID_TREE)
    const windowsPath = `${join(root, BUNDLE_DIR)}\\..\\elsewhere`
    await expect(consumer.load(windowsPath)).rejects.toThrow(consumer.windowsPathRejection)
  })
})

describe('bundle loader cross-consumer parity', () => {
  it('returns deeply equal results for the same directory fixture', async () => {
    const root = await withFixtureTree(VALID_TREE)
    const target = join(root, BUNDLE_DIR)
    const viaCli = await loadBundleViaCli(nodeFsPort, resolveBundlePath(target, new Map<string, string>()))
    const viaMcp = await loadBundleViaMcp(target)

    expect(viaMcp).toEqual(viaCli)
  })

  it('returns deeply equal results for the same traversal zip fixture', async () => {
    const root = await withFixtureTree(VALID_TREE)
    const zipPath = join(root, 'traversal.zip')
    await writeFile(zipPath, zipOf(TRAVERSAL_ZIP_ENTRIES))
    const viaCli = await loadBundleViaCli(nodeFsPort, resolveBundlePath(zipPath, new Map<string, string>()))
    const viaMcp = await loadBundleViaMcp(zipPath)

    expect(viaMcp).toEqual(viaCli)
  })

  it('returns deeply equal results for the same symlink-escape fixture', async () => {
    const root = await withFixtureTree(SYMLINK_ESCAPE_TREE)
    const target = join(root, BUNDLE_DIR)
    const viaCli = await loadBundleViaCli(nodeFsPort, resolveBundlePath(target, new Map<string, string>()))
    const viaMcp = await loadBundleViaMcp(target)

    expect(viaMcp).toEqual(viaCli)
  })
})
