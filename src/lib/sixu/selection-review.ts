/** A completed AI request is a proposal. Only an explicit, still-valid apply writes. */
export function deferredSelectionReview(options: { current: () => boolean; matches: () => boolean; apply: () => boolean; dispose: () => void }) {
  let closed = false
  return {
    apply() {
      if (closed || !options.current() || !options.matches()) return false
      const applied = options.apply()
      if (applied) { closed = true; options.dispose() }
      return applied
    },
    discard() { if (!closed) { closed = true; options.dispose() } },
  }
}
