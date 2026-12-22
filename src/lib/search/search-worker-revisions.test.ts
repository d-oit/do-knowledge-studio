import { describe, expect, it, vi } from 'vitest'
import type { Entity, Claim } from '@/lib/studio/types'
import { handleWorkerMessage, type SearchWorkerRequest, type SearchWorkerResponse } from './search-worker'
import { SearchWorkerClient } from './search-worker-client'
import { search } from './retrieval'

const entities: Entity[] = [{
  id: 'entity-a',
  name: 'Alpha',
  type: 'concept',
  description: 'original corpus',
  content: 'alpha original',
  tags: [],
  links: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}]

const claims: Claim[] = [{
  id: 'claim-a',
  entityId: 'entity-a',
  statement: 'original claim',
  confidence: 0.9,
  verification: 'verified',
  createdAt: '2026-01-01T00:00:00.000Z',
}]

const editedEntities = entities.map((entity) => ({ ...entity, content: 'edited corpus' }))
const editedClaims = claims.map((claim) => ({ ...claim, statement: 'edited claim' }))

type MockRequest = SearchWorkerRequest & { corpusRevision: number }

const makeWorker = () => {
  const requests: MockRequest[] = []
  let messageHandler: ((event: MessageEvent<SearchWorkerResponse>) => void) | null = null
  const worker = {
    postMessage: vi.fn((request: MockRequest) => { requests.push(request) }),
    terminate: vi.fn(),
    set onmessage(handler: (event: MessageEvent<SearchWorkerResponse>) => void) {
      messageHandler = handler
    },
  } as unknown as Worker
  const reply = (response: SearchWorkerResponse) => {
    messageHandler?.({ data: response } as MessageEvent<SearchWorkerResponse>)
  }
  return { worker, requests, reply }
}

describe('search worker corpus revisions', () => {
  it('invalidates an older query on edit and ignores its late reply', async () => {
    const { worker, requests, reply } = makeWorker()
    const client = new SearchWorkerClient(worker)
    const first = client.searchAsync(entities, claims, 'original', 5)
    const firstAssertion = expect(first).rejects.toThrow('Search corpus changed')
    const second = client.searchAsync(editedEntities, editedClaims, 'edited', 5)
    await firstAssertion

    const firstSearch = requests.find((request) => request.type === 'SEARCH')
    const secondSearch = requests.filter((request) => request.type === 'SEARCH')[1]
    expect(firstSearch?.corpusRevision).toBe(1)
    expect(secondSearch?.corpusRevision).toBe(2)

    reply({
      id: firstSearch!.id,
      type: 'SUCCESS',
      corpusRevision: firstSearch!.corpusRevision,
      results: [{ id: 'stale', type: 'entity', name: 'Stale', snippet: '', score: 1 }],
    })
    reply({
      id: secondSearch!.id,
      type: 'SUCCESS',
      corpusRevision: secondSearch!.corpusRevision,
      results: [{ id: 'fresh', type: 'entity', name: 'Fresh', snippet: '', score: 1 }],
    })
    await expect(second).resolves.toEqual([
      expect.objectContaining({ id: 'fresh' }),
    ])
    client.terminate()
  })

  it('re-seeds after reset and rejects queries invalidated by reset', async () => {
    const { worker, requests, reply } = makeWorker()
    const client = new SearchWorkerClient(worker)
    const pending = client.searchAsync(entities, claims, 'original', 5)
    const pendingAssertion = expect(pending).rejects.toThrow('Search worker was reset')
    client.reset()
    await pendingAssertion

    const next = client.searchAsync(entities, claims, 'original', 5)
    const searches = requests.filter((request) => request.type === 'SEARCH')
    const reset = requests.find((request) => request.type === 'RESET')
    const lastSearch = searches[searches.length - 1]
    expect(reset?.corpusRevision).toBe(2)
    expect(lastSearch.corpusRevision).toBe(3)
    expect(requests.filter((request) => request.type === 'SET_CORPUS')).toHaveLength(2)
    reply({
      id: lastSearch.id,
      type: 'SUCCESS',
      corpusRevision: lastSearch.corpusRevision,
      results: [],
    })
    await expect(next).resolves.toEqual([])
    client.terminate()
  })

  it('rejects a mismatched reply instead of applying it to the current query', async () => {
    const { worker, requests, reply } = makeWorker()
    const client = new SearchWorkerClient(worker)
    const pending = client.searchAsync(entities, claims, 'original', 5)
    const request = requests.find((candidate) => candidate.type === 'SEARCH')!
    reply({
      id: request.id,
      type: 'SUCCESS',
      corpusRevision: request.corpusRevision + 1,
      results: [{ id: 'wrong', type: 'entity', name: 'Wrong', snippet: '', score: 1 }],
    })
    await expect(pending).rejects.toThrow('Search corpus changed')
    client.terminate()
  })

  it('rejects stale worker requests and preserves fallback ranking parity', () => {
    const replies: SearchWorkerResponse[] = []
    const postReply = (response: SearchWorkerResponse) => { replies.push(response) }
    handleWorkerMessage({ id: 'set-a', type: 'SET_CORPUS', corpusRevision: 100, entities, claims }, postReply)
    handleWorkerMessage({ id: 'set-b', type: 'SET_CORPUS', corpusRevision: 101, entities: editedEntities, claims: editedClaims }, postReply)
    handleWorkerMessage({ id: 'late', type: 'SEARCH', corpusRevision: 100, query: 'edited' }, postReply)
    handleWorkerMessage({ id: 'current', type: 'SEARCH', corpusRevision: 101, query: 'edited' }, postReply)

    expect(replies.find((reply) => reply.id === 'late')).toMatchObject({ type: 'ERROR', corpusRevision: 100 })
    const current = replies.find((reply) => reply.id === 'current')
    expect(current).toMatchObject({ type: 'SUCCESS', corpusRevision: 101 })
    if (current?.type !== 'SUCCESS') throw new Error('expected current search to succeed')
    expect(current.results).toEqual(search(editedEntities, editedClaims, 'edited'))
  })
})
