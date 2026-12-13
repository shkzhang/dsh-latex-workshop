/** Text windows shared by the editor, model request and suggestion caches. */
export const INLINE_BEFORE = 3200
export const INLINE_AFTER = 1000

/**
 * @param query Model selection and text on either side of the insertion.
 * @returns The same bounded context for cache reads and writes.
 */
export function inlineCacheKey(query: { modelKey: string; prefix: string; suffix: string }) {
  const prefixTail = query.prefix.replace(/\r\n/g, '\n').slice(-INLINE_BEFORE)
  const suffixHead = query.suffix.replace(/\r\n/g, '\n').slice(0, INLINE_AFTER)
  return { prefixTail, suffixHead, key: JSON.stringify([query.modelKey, prefixTail, suffixHead]) }
}
