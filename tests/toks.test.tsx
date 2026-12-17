import { expect, test } from 'claude-code/testing'
import type { TurnStepChunk, TurnStepResult } from 'claude-code'

const STEP = { turnId: 't1', index: 0, model: 'test', messageCount: 1 } as const
const USAGE = {
  input_tokens: 1,
  output_tokens: 120,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  model: 'test',
} as const
const RESULT: TurnStepResult = { turnId: 't1', index: 0, answer: 'hello world', toolUses: [], stopReason: 'end_turn', usage: USAGE }
const CHUNKS: TurnStepChunk[] = [
  { kind: 'thinking', index: 0, text: 'hm' },
  { kind: 'text', index: 1, text: 'hello ' },
  { kind: 'text', index: 1, text: 'world' },
  { kind: 'stop', stopReason: 'end_turn', usage: USAGE },
]

const SPINNER = {
  plugin: 'toks',
  component: 'Spinner',
  requestId: 'main',
  surface: 'terminal',
  props: { word: 'Sauteing', message: null, suffix: '…', mode: 'responding' },
} as const

test('a reply streams through unchanged', async ($, on) => {
  // Stands for the engine: the response it streams and what it returns.
  on('turn.step', async function* () {
    for (const chunk of CHUNKS) yield chunk

    return RESULT
  })

  const seen: TurnStepChunk[] = []
  const stream = $.turn.step(STEP)
  for await (const chunk of stream) seen.push(chunk)

  expect(seen).toEqual(CHUNKS)
})

test("a subagent's reply is passed on untouched", async ($, on) => {
  on('turn.step', async function* () {
    for (const chunk of CHUNKS) yield chunk

    return RESULT
  })

  const seen: TurnStepChunk[] = []
  const stream = $.turn.step({ ...STEP, agentId: 'a1' })
  for await (const chunk of stream) seen.push(chunk)

  expect(seen).toEqual(CHUNKS)
})

test('the spinner line is the engine\'s own until a speed is known', async ($, on) => {
  let suffix = ''
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('ui.render', ($, e) => {
    if (e.component === 'Spinner') suffix = e.props.suffix
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const ui = await $.ui.mount(SPINNER)
  expect(suffix).toBe('…')
  await ui.unmount()
})

test('the spinner line carries the speed after its ellipsis', async ($, on) => {
  let suffix = ''
  on('state.get', () => ({ value: { value: 87, version: 1 } }))
  on('ui.render', ($, e) => {
    if (e.component === 'Spinner') suffix = e.props.suffix
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const ui = await $.ui.mount(SPINNER)
  expect(suffix).toBe('… 87 tok/s')
  await ui.unmount()
})
