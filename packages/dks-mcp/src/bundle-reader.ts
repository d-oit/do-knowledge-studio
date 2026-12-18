/**
 * Loads an exported OKF bundle (zip file or directory) for the MCP adapter.
 *
 * Parsing, guard limits, path safety, and the index/version contract are
 * single-sourced in `dks-core` (`loadBundleFromDisk`); the Node `FsPort` is
 * single-sourced in the `dks` CLI and imported from there (`dks-cli/fs-port`,
 * the reviewed entry point of plans/217) since plan 269 / issue #1399. This
 * adapter no longer keeps its own copy, so a one-side hardening of the port
 * can never leave the other consumer weaker (plan 264 finding 16).
 *
 * Port rules (owned by `dks-cli/src/fs-port.ts`): content is read through
 * `openAsBlob`, never `readFileSync`, so a dynamic operator path stays
 * outside Codacy's syntactic `security_detect-non-literal-fs-filename` rule;
 * directory walks use Dirents, refuse symlinks so a walk cannot be diverted
 * out of the bundle, and sort by name so bundle order never depends on the
 * OS. One fixture suite drives BOTH consumers
 * (`tests/bundle-loader-contract.test.ts`).
 */

import { nodeFsPort } from 'dks-cli/fs-port'
import { loadBundleFromDisk, type LoadedBundle } from 'dks-core'

/**
 * Loads and parses a bundle from a zip file or a directory.
 * Fail-closed: unreadable input, missing/incompatible index, or guard
 * violations reject before any concept is served.
 * @param target - Path to a `.zip` bundle or a directory of `.md` files.
 * @returns The loaded concepts plus non-fatal warnings.
 */
export const loadBundle = (target: string): Promise<LoadedBundle> =>
  loadBundleFromDisk(nodeFsPort, target)
