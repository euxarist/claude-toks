import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

// The speed the spinner line shows. Held in $.state so a write redraws the line.
const rate = atom({ plugin: 'toks', key: 'rate' } as const, null)

// How often the live number is refreshed while a reply streams.
const REFRESH_MS = 500
// A reply's first moments are too short a sample to show a speed for.
const SETTLE_MS = 300

export const register: Register = on => {
  // The API reports a reply's token count only when it ends. While it streams the
  // count is estimated from the characters seen, at the ratio the last replies had.
  let charsPerToken = 4

  // One model request of the main loop: every piece passes through unchanged.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) {
      return yield* next(e)
    }

    let firstAt = 0
    let shownAt = 0
    let chars = 0

    const stream = next(e)
    for await (const chunk of stream) {
      const now = performance.now()
      // From the first piece of any kind, so thinking that is not shown still counts as time.
      if (firstAt === 0) firstAt = now

      if (chunk.kind === 'text' || chunk.kind === 'thinking') chars += chunk.text.length
      else if (chunk.kind === 'input') chars += chunk.json.length

      const elapsed = now - firstAt
      if (chunk.kind === 'stop') {
        const tokens = chunk.usage?.output_tokens ?? 0
        if (tokens > 0 && elapsed > 0) {
          if (chars >= 200) charsPerToken = Math.min(6, Math.max(1.5, chars / tokens))
          if (elapsed >= SETTLE_MS) {
            const exact = Math.round((tokens * 1000) / elapsed)
            void update($, rate, () => exact).catch(() => undefined)
          }
        }
      } else if (elapsed >= SETTLE_MS && now - shownAt >= REFRESH_MS) {
        shownAt = now
        const live = Math.round((chars / charsPerToken) * 1000 / elapsed)
        // Hidden thinking streams no characters: keep the last real speed instead of showing 0.
        if (live > 0) void update($, rate, () => live).catch(() => undefined)
      }

      yield chunk
    }

    return await stream.result
  })

  // `Sauteing… 87 tok/s (12s · ↓ 300 tokens)`: the engine draws the time and the tokens after it.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    const now = await read($, rate)
    if (now === null) return next(e)

    return next({ ...e, props: { ...e.props, suffix: `${e.props.suffix} ${now} tok/s` } })
  })
}
