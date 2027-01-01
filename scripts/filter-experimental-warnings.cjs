// Preloaded via NODE_OPTIONS=--require before vitest workers start.
// jsdom 31.3+ calls undici's interceptors.decompress() when constructing a
// JSDOM instance (during environment setup, before setupFiles run). undici 7.x
// emits ExperimentalWarning from createDecompressInterceptor once per process;
// vitest spawns one worker per test file, flooding output (368× per run).
// This is third-party dependency noise with no actionable fix on our side.
// Filter just this one warning; leave all others untouched.
const originalEmitWarning = process.emitWarning.bind(process)
process.emitWarning = (warning, ...args) => {
  const message = typeof warning === 'string' ? warning : warning.message
  if (message.includes('DecompressInterceptor is experimental')) {
    return
  }
  return originalEmitWarning(warning, ...args)
}
