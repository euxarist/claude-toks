// Output tokens per second of the reply now streaming, or of the last one; null before the first.
export type ToksRate = number | null

declare module 'claude-code' {
  interface PluginState {
    toks: { rate: ToksRate }
  }
}
