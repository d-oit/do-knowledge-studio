/**
 * Offline import of MCP proposal batches (#1466).
 *
 * ONE local JSON file, read with the reader the browser already has. There is
 * no URL fetch, no bundle read and no store access here: this module turns
 * untrusted JSON into a preview where every item is explicitly `add`, `skip`
 * or `refuse` with a reason. Only `add` items carry a proposal record, and
 * only an explicit "Add to review inbox" writes even those. Canonical
 * entities, claims and links stay untouched until the existing per-item accept
 * runs (ADR 054).
 *
 * The schema, the version gate and the safety limits come from `dks-core`, the
 * same module the MCP producer builds its batches with, so a contract drift
 * fails a test on both sides instead of at review time.
 */
import {
  MAX_PROPOSAL_BATCH_CHARS,
  computeProposalItemId,
  parseProposalBatch,
  type ProposalBundleSource,
  type ProposalItem,
} from 'dks-core'
import type { SynthesisProposal } from './types'
import type {
  ImportContext,
  ImportDisposition,
  ImportFailure,
  ImportOrigin,
  ImportPreview,
  ImportPreviewItem,
  ItemOutcome,
} from './import-types'
import { itemTitle, reviewItem } from './import-records'

export type {
  ImportContext,
  ImportDisposition,
  ImportFailure,
  ImportFailureReason,
  ImportPreview,
  ImportPreviewItem,
  ImportReason,
  ProposalItemSourceView,
} from './import-types'

/** Provenance view rendered beside one item. */
const toSourceView = (item: ProposalItem, bundle: ProposalBundleSource) => ({
  bundleId: bundle.bundleId,
  ...(bundle.bundleVersion === undefined ? {} : { bundleVersion: bundle.bundleVersion }),
  bundleDigest: bundle.bundleDigest,
  ...(item.source === undefined
    ? {}
    : {
        conceptId: item.source.conceptId,
        conceptName: item.source.conceptName,
        ...(item.source.conceptRevision === undefined
          ? {}
          : { conceptRevision: item.source.conceptRevision }),
      }),
})

/** Refusal row for a slot that failed item validation. */
const invalidRow = (
  index: number,
  bundle: ProposalBundleSource,
): ImportPreviewItem => ({
  key: `invalid-${index}`,
  kind: 'unknown',
  title: `Item ${index + 1}`,
  disposition: 'refuse',
  reasons: ['invalid-item'],
  source: {
    bundleId: bundle.bundleId,
    ...(bundle.bundleVersion === undefined ? {} : { bundleVersion: bundle.bundleVersion }),
    bundleDigest: bundle.bundleDigest,
  },
  proposal: null,
})

/**
 * Reviews one valid item, adding the duplicate-id guard that only exists
 * within a single file (the inbox check lives in the reviewer).
 */
const reviewUniqueItem = (
  item: ProposalItem,
  seen: Set<string>,
  context: ImportContext,
  origin: ImportOrigin,
): ItemOutcome => {
  if (seen.has(item.id)) {
    return { disposition: 'refuse', reasons: ['duplicate-item'], proposal: null }
  }
  seen.add(item.id)
  // A hand-edited id would otherwise let an attacker reuse a reviewed id for
  // different content, so the id is recomputed from the item itself.
  if (computeProposalItemId(item) !== item.id) {
    return { disposition: 'refuse', reasons: ['integrity'], proposal: null }
  }
  return reviewItem(item, context, origin)
}

/** Places valid and invalid items back into their original file order. */
const buildRows = (
  parsed: Extract<ReturnType<typeof parseProposalBatch>, { ok: true }>,
  context: ImportContext,
  origin: ImportOrigin,
): ImportPreviewItem[] => {
  const invalidByIndex = new Map(parsed.invalidItems.map((failure) => [failure.index, failure]))
  const total = parsed.items.length + parsed.invalidItems.length
  const rows: ImportPreviewItem[] = []
  const seen = new Set<string>()
  let cursor = 0
  for (let index = 0; index < total; index += 1) {
    if (invalidByIndex.has(index)) {
      rows.push(invalidRow(index, origin.bundle))
      continue
    }
    const item = parsed.items[cursor]
    cursor += 1
    if (item === undefined) continue
    const result = reviewUniqueItem(item, seen, context, origin)
    rows.push({
      key: item.id,
      kind: item.payload.kind,
      title: itemTitle(item),
      disposition: result.disposition,
      reasons: result.reasons,
      source: toSourceView(item, origin.bundle),
      proposal: result.proposal,
    })
  }
  return rows
}

/** Counts rows by disposition. */
const countBy = (rows: ImportPreviewItem[], disposition: ImportDisposition): number =>
  rows.filter((row) => row.disposition === disposition).length

/**
 * Turns untrusted batch JSON into a reviewable preview.
 *
 * Size is checked before parsing, the version before items, and one bad item
 * never hides its siblings. Nothing here reads storage or the network.
 * @param text - Raw file text the person chose.
 * @param context - Local corpus and current inbox.
 * @returns A preview, or a refusal naming the document-level problem.
 */
export const buildImportPreview = (
  text: string,
  context: ImportContext,
): ImportPreview | ImportFailure => {
  if (text.length > MAX_PROPOSAL_BATCH_CHARS) {
    return {
      ok: false,
      reason: 'too-large',
      message: `The file is larger than ${MAX_PROPOSAL_BATCH_CHARS} characters.`,
    }
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(text)
  } catch (error) {
    // Logged for diagnosis; the message shown to the person stays generic.
    console.error('MCP proposal import: file is not JSON', error)
    return { ok: false, reason: 'not-json', message: 'The file is not valid JSON.' }
  }
  const parsed = parseProposalBatch(parsedJson)
  if (!parsed.ok) return { ok: false, reason: parsed.reason, message: parsed.message }
  const { batch } = parsed
  const origin: ImportOrigin = { batchId: batch.batchId, bundle: batch.source }
  const rows = buildRows(parsed, context, origin)
  return {
    ok: true,
    batchId: batch.batchId,
    createdAt: batch.createdAt,
    source: batch.source,
    items: rows,
    addCount: countBy(rows, 'add'),
    skipCount: countBy(rows, 'skip'),
    refuseCount: countBy(rows, 'refuse'),
  }
}

/** The proposal records an explicit "Add to review inbox" stores. */
export const proposalsToAdd = (preview: ImportPreview): SynthesisProposal[] =>
  preview.items.flatMap((item) => (item.proposal === null ? [] : [item.proposal]))
