/** Local structure of a figure at a blank insertion line. */
interface Environment {
  name: string
  depth: number
  image?: string
  caption?: 'numbered' | 'unnumbered'
  label?: string
}

const figureName = /^(?:figure\*?|subfigure)$/

/**
 * A subfigure owns its caption and label, but its image also contributes to the parent figure.
 * @param prefix Text before the caret.
 * @param suffix Text after the caret.
 * @returns The missing commands, an empty template to suppress prose, or undefined outside a figure slot.
 */
export function figureSlot(prefix: string, suffix: string) {
  const indent = prefix.slice(prefix.lastIndexOf('\n') + 1)
  if (indent.trim() || suffix.split('\n', 1)[0]!.trim() || !prefix.includes('\\begin')) return
  const stack: Environment[] = []
  let depth = 0
  // Ignore comments and escaped literals. Consume graphic options and the path as one token.
  const tokens = /%[^\n]*|\\(begin|end)\s*\{([^{}\n]+)\}|\\includegraphics\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}|\\(caption|label)(?![a-zA-Z@])\*?(?:\s*\{([^{}\n]*)\})?|\\.|[{}]/g
  function scan(text: string, target?: Environment) {
    for (const [token, op, name, path, command, argument] of text.matchAll(tokens)) {
      if (token === '{') depth++
      else if (token === '}') depth = Math.max(0, depth - 1)
      else if (op === 'begin') stack.push({ name, depth })
      else if (op === 'end' && stack.at(-1)?.name === name) {
        const closed = stack.pop()
        if (closed === target) return true
      } else if (path) {
        if (target) return false // The caret is still before another graphic.
        for (const env of stack) if (figureName.test(env.name)) env.image = path
      } else if (command) {
        const owner = stack.at(-1)
        if (!owner) continue
        if (command === 'label') owner.label = argument ?? ''
        else owner.caption = token.startsWith('\\caption*') ? 'unnumbered' : 'numbered'
      }
    }
    return false
  }
  scan(prefix)
  const slot = stack.at(-1)
  if (!slot || !figureName.test(slot.name) || depth !== slot.depth) return
  const skip = { template: '', generateCaption: false, userText: '' }
  const { image, caption } = slot
  if (!image || !scan(suffix, slot) || (!caption && slot.caption)) return skip
  const commands: string[] = []
  if (!caption) commands.push('\\caption{}')
  const filename = image.split('/').at(-1)!
  const stem = filename.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  const key = slot.label ?? (stem ? `fig:${stem}` : '')
  if (key && slot.label === undefined && caption !== 'unnumbered') commands.push(`\\label{${key}}`)

  // Restrict model input to this graphic and a nearby reference, not unrelated paper paragraphs.
  const context = (prefix + suffix).replace(/%[^\n]*|\\./g, token => token.startsWith('%') ? '' : token)
  const reference = key && context.split('\n').find(line => line.includes(`ref{${key}}`))
  const language = /\p{Script=Han}{2}/u.test(reference || context) ? 'Chinese' : 'English'
  const userText = `Caption language: ${language}\nImage filename: ${filename}` + (reference ? `\nReference: ${reference}` : '')
  return { template: commands.join('\n' + indent), generateCaption: !caption, userText }
}
