import { describe, it, expect } from 'vitest'
import { parseOkfBundle } from './import'

describe('OKF Bundle Import', () => {
  it('correctly parses an OKF bundle round-trip', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "0.2"\n---\n# Knowledge Bundle')
    filesMap.set('log.md', '# Directory Update Log\n\n## 2026-07-24\n* Updated')
    filesMap.set(
      'concepts/google-cloud-platform.md',
      `---
type: Concept
title: Google Cloud Platform
description: A suite of cloud computing services.
tags:
  - cloud
  - google
sources:
  - id: src-1
    resource: https://github.com/GoogleCloudPlatform/knowledge-catalog
    title: Announcement blog post
status: stable
generated:
  by: do-knowledge-studio/0.1.0
  at: 2026-07-24T00:00:00.000Z
---

Google Cloud Platform provides infrastructure as a service.

# Claims

- OKF v0.2 was released in July 2026.[^src-1]

[^src-1]: Announcement blog post
`,
    )

    /** The result. */
    const result = parseOkfBundle(filesMap)
    expect(result.errors.length).toBe(0)
    expect(result.entities.length).toBe(1)
    expect(result.claims.length).toBe(1)

    /** The entity. */
    const entity = result.entities[0]
    expect(entity.id).toBe('concepts/google-cloud-platform')
    expect(entity.name).toBe('Google Cloud Platform')
    expect(entity.type).toBe('concept')
    expect(entity.description).toBe('A suite of cloud computing services.')
    expect(entity.tags).toEqual(['cloud', 'google'])
    expect(entity.links).toEqual([])

    /** The claim. */
    const claim = result.claims[0]
    expect(claim.entityId).toBe('concepts/google-cloud-platform')
    expect(claim.statement).toBe('OKF v0.2 was released in July 2026.')
    expect(claim.source).toBe('https://github.com/GoogleCloudPlatform/knowledge-catalog')
    expect(claim.evidence).toBe('Announcement blog post')
  })

  it('keeps `# Related` concepts as entity links instead of dropping them', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set(
      'concepts/alpha.md',
      `---
type: Concept
title: Alpha
---

Body text.

# Related

* [Beta](/concepts/beta.md)
* [Ghost](/concepts/ghost.md)
`,
    )

    /** The result. */
    const result = parseOkfBundle(filesMap)
    expect(result.errors.length).toBe(0)
    expect(result.entities[0].links).toEqual([
      { targetId: 'concepts/beta', relation: 'related' },
      { targetId: 'concepts/ghost', relation: 'related' },
    ])
  })

  it('tolerates unknown types, unknown frontmatter keys, and missing optional fields', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set(
      'concepts/unknown-type.md',
      `---
type: SuperSpecialNewType
title: Unknown Type Title
something_unknown: value
---

Body
`,
    )

    /** The result. */
    const result = parseOkfBundle(filesMap)
    expect(result.errors.length).toBe(0)
    expect(result.entities.length).toBe(1)

    /** The entity. */
    const entity = result.entities[0]
    expect(entity.type).toBe('concept') // fallbacks to concept
    expect(entity.name).toBe('Unknown Type Title')
  })

  it('derives claim verification from the concept trust tier, never hardcodes it', () => {
    /** The make bundle. */
    const makeBundle = (verifiedYaml: string) =>
      new Map<string, string>([[
        'concepts/verified-concept.md',
        `---
type: Concept
title: Verified Concept
${verifiedYaml}---

Body text.

# Claims

- This claim is backed by a human review.
`,
      ]])

    /** The human verified. */
    const humanVerified = parseOkfBundle(
      makeBundle('verified:\n  - by: human:jules\n    at: 2026-07-24T00:00:00Z\n'),
    )
    expect(humanVerified.claims[0].verification).toBe('verified')

    /** The machine only. */
    const machineOnly = parseOkfBundle(
      makeBundle('verified:\n  - by: process:automated-scanner\n    at: 2026-07-24T00:00:00Z\n'),
    )
    expect(machineOnly.claims[0].verification).toBe('unverified')

    /** The no verification. */
    const noVerification = parseOkfBundle(makeBundle(''))
    expect(noVerification.claims[0].verification).toBe('unverified')
  })

  it('fails gracefully on invalid yaml or missing frontmatter', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set('concepts/invalid.md', 'Just some random markdown content without frontmatter block.')

    /** The result. */
    const result = parseOkfBundle(filesMap)
    expect(result.entities.length).toBe(0)
    expect(result.errors.length).toBe(1)
    expect(result.errors[0]).toContain('missing or unparseable frontmatter')
  })

  it('reports an unsupported okf_version on index.md as a non-fatal error', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "1.0"\n---\n# Knowledge Bundle')
    filesMap.set('concepts/ok.md', '---\ntype: Concept\ntitle: OK\n---\n\nBody')

    /** The result. */
    const result = parseOkfBundle(filesMap)
    // §11 conformance: keep parsing valid concept files even when the version differs.
    expect(result.entities.length).toBe(1)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('unsupported okf_version "1.0"')
  })

  it('reports a missing okf_version on index.md', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '# Knowledge Bundle')

    /** The result. */
    const result = parseOkfBundle(filesMap)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('missing okf_version')
  })

  it('accepts a compatible okf_version on index.md', () => {
    /** The files map. */
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "0.2.1"\n---\n# Knowledge Bundle')

    /** The result. */
    const result = parseOkfBundle(filesMap)
    expect(result.errors).toHaveLength(0)
  })

  it('preserves aliases from frontmatter onto the studio entity (#1465)', () => {
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "0.2"\n---\n# Knowledge Bundle')
    filesMap.set(
      'persons/robert.md',
      `---
type: Person
title: Robert
aliases:
  - Bob
  - Bobby
---

Robert body.
`,
    )

    const result = parseOkfBundle(filesMap)
    expect(result.errors).toHaveLength(0)
    expect(result.entities).toHaveLength(1)
    expect(result.entities[0].aliases).toEqual(['Bob', 'Bobby'])
    expect(result.entities[0].name).toBe('Robert')
  })

  it('leaves aliases undefined when frontmatter has none (#1465)', () => {
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "0.2"\n---\n# Knowledge Bundle')
    filesMap.set('concepts/plain.md', '---\ntype: Concept\ntitle: Plain\n---\n\nBody')

    const result = parseOkfBundle(filesMap)
    expect(result.entities[0].aliases).toBeUndefined()
  })
})
describe('OKF Bundle Import — §2 bundle-relative path contract', () => {
  /** Builds a minimal valid bundle with one extra file at `path`. */
  const bundleWith = (path: string): Map<string, string> => {
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "0.2"\n---\n# Knowledge Bundle')
    filesMap.set('log.md', '# Directory Update Log')
    filesMap.set(path, '---\ntitle: T\ntype: concept\n---\nbody')
    return filesMap
  }

  it('rejects drive-rooted entries and names the path (ids must stay bundle-relative)', () => {
    const result = parseOkfBundle(bundleWith('C:/Windows/evil.md'))
    expect(result.entities).toHaveLength(0)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('C:/Windows/evil.md')
    expect(result.errors[0]).toContain('not a bundle-relative path')
  })

  it('rejects absolute entries (leading slash)', () => {
    const result = parseOkfBundle(bundleWith('/etc/passwd.md'))
    expect(result.entities).toHaveLength(0)
    expect(result.errors[0]).toContain('not a bundle-relative path')
  })

  it('rejects backslash drive-rooted entries', () => {
    const result = parseOkfBundle(bundleWith('C:\\Windows\\evil.md'))
    expect(result.entities).toHaveLength(0)
    expect(result.errors[0]).toContain('not a bundle-relative path')
  })

  it('still accepts normal bundle-relative entries next to rejected ones', () => {
    const filesMap = bundleWith('C:/Windows/evil.md')
    filesMap.set('concepts/legit.md', '---\ntitle: Legit\ntype: concept\n---\nbody')
    const result = parseOkfBundle(filesMap)
    expect(result.entities.map((e) => e.id)).toEqual(['concepts/legit'])
    expect(result.errors).toHaveLength(1)
  })
})

describe('OKF Bundle Import — §2 edge: backslash-rooted names', () => {
  it('rejects root-backslash entries ("\\foo.md" would mint the id "\\foo")', () => {
    const filesMap = new Map<string, string>()
    filesMap.set('index.md', '---\nokf_version: "0.2"\n---\n# Knowledge Bundle')
    filesMap.set('log.md', '# Directory Update Log')
    filesMap.set('\\foo.md', '---\ntitle: T\ntype: concept\n---\nbody')
    const result = parseOkfBundle(filesMap)
    expect(result.entities).toHaveLength(0)
    expect(result.errors[0]).toContain('\\foo.md')
    expect(result.errors[0]).toContain('not a bundle-relative path')
  })
})

describe('OKF Bundle Import — §2 edge: rooted forms of reserved names', () => {
  it('rejects "/log.md" and "C:/log.md" instead of silently consuming them as reserved', () => {
    for (const path of ['/log.md', 'C:/log.md', '\\log.md']) {
      const filesMap = new Map<string, string>()
      filesMap.set('index.md', '---\nokf_version: "0.2"\n---\n# Knowledge Bundle')
      filesMap.set(path, '# log')
      const result = parseOkfBundle(filesMap)
      expect(result.errors, `path: ${path}`).toHaveLength(1)
      expect(result.errors[0]).toContain('not a bundle-relative path')
    }
  })
})

describe('OKF Bundle Import — §2 edge: rooted forms of index.md', () => {
  it('rejects "/index.md" and "C:/index.md" instead of consuming them as the reserved index', () => {
    for (const path of ['/index.md', 'C:/index.md', '\\index.md']) {
      const filesMap = new Map<string, string>()
      filesMap.set(path, '---\nokf_version: "0.2"\n---\n# index')
      const result = parseOkfBundle(filesMap)
      expect(result.errors, `path: ${path}`).toHaveLength(1)
      expect(result.errors[0]).toContain('not a bundle-relative path')
    }
  })
})
