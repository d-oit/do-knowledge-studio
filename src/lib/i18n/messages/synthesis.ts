/**
 * Synthesis Inbox messages (#1057).
 *
 * Scope module for `synthesis-inbox-panel.tsx`, following the per-view i18n
 * convention in `src/lib/i18n/t.ts`.
 */
import { makeT } from '@/lib/i18n/t'
import type {
  ImportFailureReason,
  ImportReason,
} from '@/lib/synthesis/mcp-import'

const messages = {
  /** Panel heading. */
  'synthesis.title': 'Synthesis inbox',
  /** What the panel does and the promise it keeps. */
  'synthesis.description':
    'Proposals the model extracted from this note. Nothing is added to your library until you accept it.',
  /** Count badge prefix. */
  'synthesis.count': 'proposals',
  /** Action that runs an extraction. */
  'synthesis.extract': 'Extract',
  /** Action label while an extraction runs. */
  'synthesis.extracting': 'Extracting…',
  /** Action that aborts a running extraction. */
  'synthesis.stop': 'Stop',
  /** Empty state with no extraction run yet. */
  'synthesis.empty': 'No proposals yet. Extract to review what the model finds in this note.',
  /** Label before the provider name. */
  'synthesis.provider': 'Provider',
  /** Label before the model name. */
  'synthesis.model': 'Model',
  /** Privacy note for providers that keep data on the device. */
  'synthesis.localOnly': 'This model runs on your device. The note text is not sent anywhere.',
  /** Privacy note for remote providers. */
  'synthesis.leavesDevice':
    'This provider is remote: the note text leaves your device for the provider to answer.',
  /** Badge on an entity proposal. */
  'synthesis.kindEntity': 'Entity',
  /** Badge on a claim proposal. */
  'synthesis.kindClaim': 'Claim',
  /** Badge on a linked-proposal item. */
  'synthesis.kindLink': 'Link',
  /** Label before the quoted evidence span. */
  'synthesis.evidence': 'Evidence',
  /** Shown when no verbatim span could be quoted. */
  'synthesis.noEvidence': 'No verbatim evidence in the note',
  /** Label before the confidence value. */
  'synthesis.confidence': 'Confidence',
  /** Hint that a proposal restates an existing entity. */
  'synthesis.duplicate': 'Looks like an existing entity',
  /** Action that creates the entity or claim. */
  'synthesis.accept': 'Accept',
  /** Accessible label for accept, naming the item. */
  'synthesis.acceptLabel': (name: string) => `Accept proposal: ${name}`,
  /** Action that discards a proposal. */
  'synthesis.reject': 'Reject',
  /** Accessible label for reject, naming the item. */
  'synthesis.rejectLabel': (name: string) => `Reject proposal: ${name}`,
  /** Status shown on an accepted proposal. */
  'synthesis.statusAccepted': 'Accepted',
  /** Status shown on a rejected proposal. */
  'synthesis.statusRejected': 'Rejected',
  /** Toast after an accept. */
  'synthesis.acceptedToast': 'Added to your library. Undo reverses it.',
  /** Toast after a reject. */
  'synthesis.rejectedToast': 'Proposal rejected',
  /** Shown when no provider is configured yet. */
  'synthesis.needProvider': 'Configure an AI provider in the AI workspace first.',
  /** Failure: the note has no text to extract from. */
  'synthesis.failure.empty-input': 'This note has no text to extract from.',
  /** Failure: the provider call failed. */
  'synthesis.failure.provider': 'The provider did not answer. Check the settings and try again.',
  /** Failure: the response was larger than the accepted cap. */
  'synthesis.failure.too-large': 'The model returned far more than expected. Try a shorter note.',
  /** Failure: the response was not JSON. */
  'synthesis.failure.not-json': 'The model did not return JSON. Try again or switch models.',
  /** Failure: the response did not match the expected schema. */
  'synthesis.failure.schema': 'The model returned an unexpected shape and was ignored.',
  /** Failure: the response proposed more items than allowed. */
  'synthesis.failure.too-many': 'The model proposed too many items at once. Try a shorter note.',
  /** Failure: the response contained nothing usable. */
  'synthesis.failure.empty': 'The model found nothing it could support with the note.',
  /** Failure: rate limit reached. */
  'synthesis.rateLimited': 'That is a lot of extractions in a minute. Wait a moment and try again.',
  /** Quick-capture success toast. */
  'synthesis.inbox.saved': 'Saved to Inbox',
  /** Heading of the imported-proposals section (#1466). */
  'synthesis.import.title': 'Import proposals from a file',
  /** What the action reads and the promise it keeps. */
  'synthesis.import.description':
    'Choose one local JSON proposal batch written by an MCP client. Nothing is added to your library: proposals wait in this inbox until you accept them one by one.',
  /** Action that opens the local file picker. */
  'synthesis.import.choose': 'Import proposals',
  /** Label while the chosen file is being read. */
  'synthesis.import.reading': 'Reading file…',
  /** Heading over the preview of the chosen file. */
  'synthesis.import.previewTitle': 'Review before importing',
  /** Line naming the bundle the batch was produced against. */
  'synthesis.import.bundle': (bundleId: string, digest: string) =>
    `Source bundle ${bundleId} · digest ${digest}`,
  /** Line naming the declared bundle version. */
  'synthesis.import.bundleVersion': (version: string) => `OKF version ${version}`,
  /** Count line of the preview. */
  'synthesis.import.counts': (add: string, skip: string, refuse: string) =>
    `${add} to import · ${skip} already present · ${refuse} refused`,
  /** Action that stores the pending proposals. */
  'synthesis.import.add': 'Add to review inbox',
  /** Action that discards the preview without storing anything. */
  'synthesis.import.cancel': 'Cancel',
  /** Toast after an import. */
  'synthesis.import.added': (count: string) => `Added ${count} proposals for review`,
  /** Shown when the file could not be read at all. */
  'synthesis.import.readFailed': 'The file could not be read.',
  /** Heading over proposals that arrived by import. */
  'synthesis.import.listTitle': 'Imported proposals',
  /** Empty state for the imported list. */
  'synthesis.import.listEmpty': 'No imported proposals yet.',
  /** Provenance line on an imported proposal. */
  'synthesis.import.fromBundle': (bundleId: string) => `From ${bundleId}`,
  /** Provenance line naming the source concept. */
  'synthesis.import.fromConcept': (conceptName: string) => `source concept ${conceptName}`,
  /** Disposition label: the item will be added. */
  'synthesis.import.disposition.add': 'Import',
  /** Disposition label: already present, nothing changes. */
  'synthesis.import.disposition.skip': 'Skip',
  /** Disposition label: refused, nothing changes. */
  'synthesis.import.disposition.refuse': 'Refuse',
  /** Failure: the file is above the size cap. */
  'synthesis.import.failure.too-large': 'That file is larger than an import batch may be.',
  /** Failure: the file is not JSON. */
  'synthesis.import.failure.not-json': 'That file is not valid JSON.',
  /** Failure: the JSON is not a single object. */
  'synthesis.import.failure.not-object': 'That file does not contain a single proposal batch.',
  /** Failure: another document type. */
  'synthesis.import.failure.wrong-format':
    'That JSON is not a proposal batch. Export it from the MCP proposal tools.',
  /** Failure: a newer or foreign envelope version. */
  'synthesis.import.failure.unsupported-version':
    'This proposal batch version is not supported by this build.',
  /** Failure: more items than one batch may carry. */
  'synthesis.import.failure.too-many-items': 'That batch carries more proposals than allowed.',
  /** Failure: the envelope shape is wrong. */
  'synthesis.import.failure.schema': 'That proposal batch is not shaped as expected.',
  /** Reason: the proposal is already stored. */
  'synthesis.import.reason.already-imported': 'Already in this inbox; its decision is kept.',
  /** Reason: the stored copy came from another bundle revision. */
  'synthesis.import.reason.revision-differs': 'The stored copy came from a different bundle revision.',
  /** Reason: the source concept is not in the library. */
  'synthesis.import.reason.absent-source-concept': 'Source concept is not in this library.',
  /** Reason: several entities match the source concept name. */
  'synthesis.import.reason.ambiguous-source-concept': 'Source concept name matches several entities.',
  /** Reason: the target concept is not in the library. */
  'synthesis.import.reason.absent-target-concept': 'Target concept is not in this library.',
  /** Reason: several entities match the target concept name. */
  'synthesis.import.reason.ambiguous-target-concept': 'Target concept name matches several entities.',
  /** Reason: a link cannot point at itself. */
  'synthesis.import.reason.self-link': 'A link cannot point at itself.',
  /** Reason: the link already exists. */
  'synthesis.import.reason.duplicate-link': 'This relation already exists.',
  /** Reason: the claim statement already exists on the entity. */
  'synthesis.import.reason.existing-claim': 'A claim with this statement already exists.',
  /** Reason: an entity with this name already exists. */
  'synthesis.import.reason.existing-entity': 'An entity with this name already exists.',
  /** Reason: the proposal quotes no evidence. */
  'synthesis.import.reason.missing-evidence': 'No quoted evidence; review it yourself.',
  /** Reason: the entity type is not registered. */
  'synthesis.import.reason.unknown-entity-type': 'Unknown entity type; check it before accepting.',
  /** Reason: the link would close a directed loop. */
  'synthesis.import.reason.cycle-risk': 'This link would close a loop between entities.',
  /** Reason: the file repeats an item id. */
  'synthesis.import.reason.duplicate-item': 'The file repeats this proposal.',
  /** Reason: the item id does not match its content. */
  'synthesis.import.reason.integrity': 'The item id does not match its content; it was edited.',
  /** Reason: the item is malformed. */
  'synthesis.import.reason.invalid-item': 'This item failed validation and was not read.',
} as const

/** Typed `translate` helper bound to the synthesis message scope. */
export const translate = makeT(messages)

/** Message key for every document-level import failure. */
const FAILURE_KEYS: Record<ImportFailureReason, keyof typeof messages> = {
  'too-large': 'synthesis.import.failure.too-large',
  'not-json': 'synthesis.import.failure.not-json',
  'not-object': 'synthesis.import.failure.not-object',
  'wrong-format': 'synthesis.import.failure.wrong-format',
  'unsupported-version': 'synthesis.import.failure.unsupported-version',
  'too-many-items': 'synthesis.import.failure.too-many-items',
  schema: 'synthesis.import.failure.schema',
}

/**
 * Localized sentence for a document-level import failure.
 * @param reason - Stable failure code from the preview.
 * @returns The message to show the person.
 */
export const translateImportFailure = (reason: ImportFailureReason): string =>
  translate(FAILURE_KEYS[reason])

/** Message key for every per-item import reason. */
const REASON_KEYS: Record<ImportReason, keyof typeof messages> = {
  'already-imported': 'synthesis.import.reason.already-imported',
  'revision-differs': 'synthesis.import.reason.revision-differs',
  'absent-source-concept': 'synthesis.import.reason.absent-source-concept',
  'ambiguous-source-concept': 'synthesis.import.reason.ambiguous-source-concept',
  'absent-target-concept': 'synthesis.import.reason.absent-target-concept',
  'ambiguous-target-concept': 'synthesis.import.reason.ambiguous-target-concept',
  'self-link': 'synthesis.import.reason.self-link',
  'duplicate-link': 'synthesis.import.reason.duplicate-link',
  'existing-claim': 'synthesis.import.reason.existing-claim',
  'existing-entity': 'synthesis.import.reason.existing-entity',
  'missing-evidence': 'synthesis.import.reason.missing-evidence',
  'unknown-entity-type': 'synthesis.import.reason.unknown-entity-type',
  'cycle-risk': 'synthesis.import.reason.cycle-risk',
  'duplicate-item': 'synthesis.import.reason.duplicate-item',
  integrity: 'synthesis.import.reason.integrity',
  'invalid-item': 'synthesis.import.reason.invalid-item',
}

/**
 * Localized sentence for one per-item reason.
 * @param reason - Stable reason code from the preview.
 * @returns The message to show next to the item.
 */
export const translateImportReason = (reason: ImportReason): string =>
  translate(REASON_KEYS[reason])
