import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetCanonicalStorageForTests } from './canonical-storage'
import { readAllRevisionRecords, readIndexedRawRecord, writeRevisionRecords } from './canonical-storage-idb'
import { isAtRestEnvelope } from './at-rest-crypto'
import {
  getAtRestSessionStatus,
  isAtRestEncryptionEnabled,
  isAtRestMigrationActive,
  lockAtRestSession,
} from './at-rest-session'
import {
  disableWorkspaceEncryption,
  enableWorkspaceEncryption,
  lockWorkspace,
  unlockWorkspace,
} from './at-rest-workspace'
import { isEncryptedRevisionRecord } from './revision-storage'
import { useStudioStore } from './store'

const PASSPHRASE = 'correct horse battery staple'
const PRIVATE_TEXT = 'Legacy malformed revision 1162'
let lockQueue = Promise.resolve()
const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, 'locks')

describe('encrypted workspace lock and unlock', () => {
  beforeEach(async () => {
    lockQueue = Promise.resolve()
    localStorage.clear()
    sessionStorage.clear()
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          _name: string,
          _options: unknown,
          operation: () => Promise<unknown>,
        ) => {
          const previous = lockQueue
          let release: () => void = () => undefined
          lockQueue = new Promise<void>((resolve) => {
            release = resolve
          })
          await previous
          try {
            return await operation()
          } finally {
            release()
          }
        },
      },
    })
    await resetCanonicalStorageForTests()
    lockAtRestSession()
  })

  afterEach(() => {
    if (originalLocksDescriptor) {
      Object.defineProperty(navigator, 'locks', originalLocksDescriptor)
    } else {
      Reflect.deleteProperty(navigator, 'locks')
    }
  })

  it('clears live corpus state on lock and encrypts legacy plaintext revisions before unlock', async () => {
    const initialEntities = useStudioStore.getState().entities.map(({ id, name }) => ({ id, name }))
    expect(initialEntities.length).toBeGreaterThan(0)
    expect((await enableWorkspaceEncryption(PASSPHRASE, PASSPHRASE)).ok).toBe(true)

    const malformedRevision = { id: 'malformed-revision-1162', privateText: PRIVATE_TEXT }
    await writeRevisionRecords([malformedRevision])
    lockWorkspace()

    const lockedState = useStudioStore.getState()
    expect(getAtRestSessionStatus()).toBe('locked')
    expect(lockedState.entities).toHaveLength(0)
    expect(lockedState.claims).toHaveLength(0)
    expect(lockedState.chat).toHaveLength(0)
    expect(lockedState.entityHistory).toHaveLength(0)
    expect(lockedState.searchQuery).toBe('')
    expect(lockedState.tagQuery).toBe('')
    expect(lockedState.pendingEntityName).toBeNull()
    expect(JSON.stringify(lockedState)).not.toContain(initialEntities[0].name)

    expect((await unlockWorkspace(PASSPHRASE)).ok).toBe(true)
    expect(
      useStudioStore.getState().entities.map(({ id, name }) => ({ id, name })),
    ).toEqual(initialEntities)
    const repairedRecord = (await readAllRevisionRecords()).find(
      (record) =>
        typeof record === 'object' &&
        record !== null &&
        'id' in record &&
        record.id === malformedRevision.id,
    )
    expect(isEncryptedRevisionRecord(repairedRecord)).toBe(true)
    expect(JSON.stringify(repairedRecord)).not.toContain(PRIVATE_TEXT)
    expect(isAtRestMigrationActive()).toBe(false)
    expect(isAtRestEnvelope(await readIndexedRawRecord())).toBe(true)

    expect((await disableWorkspaceEncryption()).ok).toBe(true)
    expect(await readAllRevisionRecords()).toContainEqual(malformedRevision)
  })

  it('requires 16 characters and matching confirmation', async () => {
    const belowMinimum = '0123456789abcde'
    const atMinimum = '0123456789abcdef'
    expect((await enableWorkspaceEncryption(belowMinimum, belowMinimum)).ok).toBe(false)
    expect((await enableWorkspaceEncryption(atMinimum, `${atMinimum}x`)).ok).toBe(false)
    expect(isAtRestEncryptionEnabled()).toBe(false)
    expect(await readIndexedRawRecord()).toBeNull()
    expect((await enableWorkspaceEncryption(atMinimum, atMinimum)).ok).toBe(true)
  })

})
