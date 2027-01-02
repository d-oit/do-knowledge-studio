/**
 * dks-core: framework-neutral Knowledge Studio domain services shared by the
 * `dks` CLI, the optional MCP adapter, and the PWA (via re-export facades).
 * This module is the single public surface of the core; it imports no React,
 * Next.js, or MCP SDK types.
 */

export {
  parseFrontmatter,
  splitFrontmatter,
  type FmResult,
  type FmValue,
} from './frontmatter.js'
export {
  deriveTrustTier,
  extractClaimLines,
  isSafePath,
  parseBundleFiles,
  parseConcept,
  parseIndexFrontmatterVersion,
  parseIndexVersion,
  parseOkfImportBundle,
  type ClaimLine,
  type ImportedClaimLike,
  type ImportedEntityLike,
  type OkfImportServiceResult,
} from './okf-parse.js'
export { LibraryIndex, DEFAULT_LIMIT, type SearchHit } from './library-index.js'
export {
  checkVaultLimits,
  isMarkdownPath,
  MAX_MARKDOWN_FILES,
  MAX_MARKDOWN_FILE_BYTES,
  MAX_MARKDOWN_TOTAL_BYTES,
  MARKDOWN_EXTENSIONS,
  parseMarkdownBundle,
  parseMarkdownImport,
  slug,
  stripMarkdownExtension,
  scanMarkdownLinks,
  type MarkdownLinkSpans,
  type MarkdownImportDraft,
  type MarkdownImportResult,
  type MarkdownImportServiceResult,
  type RelativeLinkSpan,
  type WikiLinkSpan,
} from './markdown.js'
export {
  buildOkfBundle,
  type CoreExportClaim,
  type CoreExportEdge,
  type CoreExportEntity,
  type OkfBundle,
  type OkfBundleFile,
} from './okf-export.js'
export { buildMarkdownExport, type MarkdownExportFile } from './markdown-export.js'
export {
  search as pwaSearch,
  getEntityMap as pwaGetEntityMap,
  resetSearchCache as pwaResetSearchCache,
  MAX_CACHE_ENTRIES,
  type FilterableDoc,
  type PwaClaimLike,
  type PwaEntityLike,
  type SearchFilter,
  type SearchResult,
} from './pwa-retrieval.js'
export {
  COMPONENT_GAP_PX,
  FORCE_LAYOUT_MAX_ITERATIONS,
  FORCE_LAYOUT_NODE_LIMIT,
  FORCE_MAX_STEP_PX,
  FORCE_SPRING_STRENGTH,
  LAYOUT_MARGIN_PX,
  LEVEL_GAP_PX,
  SIBLING_GAP_PX,
  STRUCTURAL_LAYOUT_NODE_LIMIT,
  STRUCTURAL_LAYOUT_VERSION,
  compareIds,
  computeHierarchyLevels,
  layoutSignature,
  normalizeTopology,
  topologyComponents,
  type HierarchyDirection,
  type HierarchyLevels,
  type LayoutLinkLike,
  type LayoutNodeLike,
  type LayoutPoint,
  type LayoutTopology,
  type LayoutWarning,
  type LayoutWarningCode,
  type StructuralLayoutKind,
} from './graph-layout.js'
export {
  forceLayout,
  hierarchicalLayout,
  radialLayout,
  type ForceLayoutOptions,
  type ForceLayoutResult,
  type StructuralLayoutOptions,
  type StructuralLayoutResult,
} from './graph-layout-coordinates.js'
export {
  buildUndirectedAdjacency,
  findShortestPath,
  pathEdgeKeys,
  pathNodeNames,
  undirectedEdgeKey,
  type GraphPathResult,
  type PathEdge,
  type PathHop,
  type PwaGraphEntityLike,
} from './graph-path.js'
export {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_FILE_PATHS,
  BACKUP_KDF_ITERATIONS,
  MAX_SAVED_SEARCHES,
  MIN_SUPPORTED_SCHEMA_VERSION,
  OPTIONAL_BACKUP_FILE_PATHS,
  REQUIRED_BACKUP_FILE_PATHS,
  SAVED_SEARCH_CLAIM_STATUSES,
  SAVED_SEARCH_MODES,
  SAVED_SEARCH_NAME_MAX_LENGTH,
  SAVED_SEARCH_QUERY_MAX_LENGTH,
  SAVED_SEARCH_TAGS_MAX,
  SAVED_SEARCH_TYPES_MAX,
  SAVED_SEARCH_UPDATED_WITHIN_DAYS_MAX,
  verifyBackupArchive,
  type BackupErrorCode,
  type BackupFailure,
  type BackupVerifyOptions,
  type BackupVerifyResult,
  type VerifiedBackupSummary,
} from './backup.js'
export {
  decodeAndVerifyCiphertext,
  decryptArchiveInner,
  verifyArchiveDigests,
  verifyEncryptionHeaderShape,
  verifyManifestShape,
  verifyPayloadInventory,
  type EncryptionHeaderFields,
  type VerifiedEncryptionHeader,
} from './backup-checks.js'
export type {
  BundleClaim,
  BundleConcept,
  BundleSource,
  CoreClaim,
  CoreEntity,
  LoadedBundle,
  TrustTier,
} from './types.js'
export {
  EXPORT_PREFIX,
  MAX_BUNDLE_ENTRIES,
  MAX_BUNDLE_UNCOMPRESSED_BYTES,
  MAX_BUNDLE_ZIP_BYTES,
  MAX_CONCEPT_BYTES,
  SUPPORTED_OKF_MAJOR,
} from './types.js'
export { loadBundleFromDisk } from './bundle-load.js'
export { SKILL_DESCRIPTION_MAX_CHARS } from './skill-rules.js'
export {
  type DirEntry,
  type FsPort,
  type FsWriterPort,
} from './io.js'
export {
  DEFAULT_SYNC_SCOPE,
  SYNC_SCOPE_SCHEMA_VERSION,
  computeScopeClosure,
  countScopeEntities,
  filterClaimsByScope,
  filterEntitiesByScope,
  type ScopedClaimLike,
  type ScopedEntityLike,
  type SyncScope,
  type SyncScopeMode,
} from './sync-scope.js'
