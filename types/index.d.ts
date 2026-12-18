// Output tokens per second of the reply now streaming, or of the last one; null before the first.
export type ToksRate = number | null

// One finished turn: its wall-clock length as its closing line shows it, and its average speed (null when it had none).
export type ToksTurn = { durationMs: number; rate: number | null }

declare module 'claude-code' {
  interface PluginState {
    toks: { rate: ToksRate; turns: readonly ToksTurn[]; agents: StateFamily<ToksRate> }
  }
}
