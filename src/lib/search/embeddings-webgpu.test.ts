import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Mock transformers before importing the module under test.
const transformersMock = vi.hoisted(() => ({ pipeline: vi.fn() }))
vi.mock('@huggingface/transformers', () => transformersMock)

import {
  disposeEmbedder,
  embedTexts,
  getEmbeddingDevice,
  resetEmbeddingProbeForTests,
  resolveEmbeddingDevice,
} from './embeddings'
import { modelFingerprintFor, SEMANTIC_MODEL_FINGERPRINT } from './semantic-digest'

const makeExtractor = (): unknown =>
  vi.fn((texts: string[]) => ({
    dims: [texts.length, 4],
    tolist: () => texts.map(() => [1, 0, 0, 0]),
  }))

describe('webgpu embedding device (Issue #1209)', () => {
  beforeEach(() => {
    resetEmbeddingProbeForTests()
    disposeEmbedder()
    transformersMock.pipeline.mockClear()
    transformersMock.pipeline.mockImplementation(() => makeExtractor())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetEmbeddingProbeForTests()
    disposeEmbedder()
  })

  it('uses webgpu when requestAdapter resolves', async () => {
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter: vi.fn().mockResolvedValue({}) },
    })
    await embedTexts(['hello'])
    expect(transformersMock.pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      expect.anything(),
      expect.objectContaining({ device: 'webgpu' }),
    )
    expect(getEmbeddingDevice()).toBe('webgpu')
  })

  it('stays on wasm when no GPU is present', async () => {
    await embedTexts(['hello'])
    expect(transformersMock.pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      expect.anything(),
      expect.objectContaining({ device: 'wasm' }),
    )
    expect(getEmbeddingDevice()).toBe('wasm')
    expect(await resolveEmbeddingDevice()).toBe('wasm')
  })

  it('retries exactly once on wasm when webgpu creation fails', async () => {
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter: vi.fn().mockResolvedValue({}) },
    })
    transformersMock.pipeline.mockRejectedValueOnce(new Error('webgpu unsupported'))
    transformersMock.pipeline.mockImplementation(() => makeExtractor())
    const vectors = await embedTexts(['hello'])
    expect(vectors).toHaveLength(1)
    expect(transformersMock.pipeline).toHaveBeenCalledTimes(2)
    expect(transformersMock.pipeline.mock.calls[0]?.[2]).toMatchObject({ device: 'webgpu' })
    expect(transformersMock.pipeline.mock.calls[1]?.[2]).toMatchObject({ device: 'wasm' })
    expect(getEmbeddingDevice()).toBe('wasm')
  })

  it('surfaces EmbedderError when both webgpu and wasm fail', async () => {
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter: vi.fn().mockResolvedValue({}) },
    })
    transformersMock.pipeline.mockRejectedValue(new Error('all backends down'))
    await expect(embedTexts(['hello'])).rejects.toMatchObject({ name: 'EmbedderError' })
    expect(transformersMock.pipeline).toHaveBeenCalledTimes(2)
  })

  it('falls back to wasm for the session after mid-session inference loss', async () => {
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter: vi.fn().mockResolvedValue({}) },
    })
    const failing = vi.fn(() => {
      throw new Error('adapter lost')
    })
    failing.mockImplementationOnce(() => ({
      dims: [1, 4],
      tolist: () => [[1, 0, 0, 0]],
    }))
    // First load succeeds on webgpu but inference throws; the retry path
    // disposes and reloads on wasm.
    transformersMock.pipeline.mockImplementationOnce(() => failing)
    transformersMock.pipeline.mockImplementation(() => makeExtractor())
    // Load on webgpu first.
    await embedTexts(['warm'])
    expect(getEmbeddingDevice()).toBe('webgpu')
    // Next inference throws on the webgpu extractor → wasm retry succeeds.
    failing.mockImplementation(() => {
      throw new Error('adapter lost')
    })
    disposeEmbedder()
    resetEmbeddingProbeForTests()
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter: vi.fn().mockResolvedValue({}) },
    })
    transformersMock.pipeline.mockClear()
    const webgpuExtractor = vi.fn(() => {
      throw new Error('adapter lost')
    })
    transformersMock.pipeline.mockImplementationOnce(() => webgpuExtractor)
    transformersMock.pipeline.mockImplementation(() => makeExtractor())
    const vectors = await embedTexts(['hello'])
    expect(vectors).toHaveLength(1)
    expect(getEmbeddingDevice()).toBe('wasm')
  })

  it('keys fingerprints by runtime device so vectors never cross devices', () => {
    expect(modelFingerprintFor('webgpu')).not.toBe(modelFingerprintFor('wasm'))
    expect(SEMANTIC_MODEL_FINGERPRINT).toBe(modelFingerprintFor('wasm'))
    expect(SEMANTIC_MODEL_FINGERPRINT.startsWith('v2:')).toBe(true)
  })
})
