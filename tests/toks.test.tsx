import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { AgentInfo, TurnStepChunk, TurnStepResult } from 'claude-code'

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

// Stands for the engine's markers that open a reply, before any hidden thinking: a test cannot
// yield an `engine` chunk of its own, and the mod starts its clock at the first chunk of any kind.
const START: TurnStepChunk = { kind: 'thinking', index: 0, text: '' }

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

// Waits in real time: the mod reads performance.now().
async function wait(ms: number): Promise<void> {
  const until = performance.now() + ms
  while (performance.now() < until) await Promise.resolve()
}

test('a reply with hidden thinking is timed from its start, the silence before the first piece included', async ($, on) => {
  // 120 tokens: silent for 600 ms (thinking the API does not stream), then 400 ms of text.
  on('turn.step', async function* () {
    yield START
    await wait(600)
    yield CHUNKS[1]!
    await wait(400)
    yield CHUNKS[3]!

    return RESULT
  })
  const written: unknown[] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value)

    return { value: { isSet: true, version: 2 } }
  })

  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await wait(20)

  // 120 tokens over about 1 s. Over the 400 ms of visible text alone it would read 300.
  const last = written.at(-1) as number
  expect(last).toBeGreaterThan(100)
  expect(last).toBeLessThan(125)
})

test('a reply with hidden tokens does not skew the live estimate of the next one', async ($, on) => {
  let step = 0
  on('turn.step', async function* () {
    step += 1
    if (step === 1) {
      // 300 characters but 600 tokens: most of the reply never streamed as text.
      yield { kind: 'text', index: 0, text: 'x'.repeat(300) }
      yield { kind: 'stop', stopReason: 'end_turn', usage: { ...USAGE, output_tokens: 600 } }

      return RESULT
    }
    await wait(400)
    // 400 characters over 600 ms of streaming: about 167 tok/s at 4 characters per token.
    yield { kind: 'text', index: 0, text: 'x'.repeat(200) }
    await wait(600)
    yield { kind: 'text', index: 0, text: 'x'.repeat(200) }
    yield { kind: 'stop', stopReason: 'end_turn', usage: { ...USAGE, output_tokens: 100 } }

    return RESULT
  })
  const written: number[] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value as number)

    return { value: { isSet: true, version: 2 } }
  })

  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await wait(20)

  // The live estimate, then the exact figure: 100 tokens over the same 600 ms.
  expect(written.length).toBe(2)
  for (const speed of written) {
    expect(speed).toBeGreaterThan(125)
    expect(speed).toBeLessThan(155)
  }
})

test('the wait for the reply to start is not timed', async ($, on) => {
  on('turn.step', async function* () {
    await wait(600)
    yield START
    yield { kind: 'text', index: 0, text: 'x'.repeat(200) }
    await wait(600)
    yield { kind: 'text', index: 0, text: 'x'.repeat(200) }
    yield { kind: 'stop', stopReason: 'end_turn', usage: { ...USAGE, output_tokens: 100 } }

    return RESULT
  })
  const written: number[] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value as number)

    return { value: { isSet: true, version: 2 } }
  })

  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await wait(20)

  // 100 tokens over 600 ms of streaming plus the 100 ms tail; the whole 1.2 s request would read 83.
  const last = written.at(-1) as number
  expect(last).toBeGreaterThan(125)
  expect(last).toBeLessThan(155)
})

test('hidden thinking before a tool call is timed even when the tool input could hold every token', async ($, on) => {
  // 200 tokens: 600 ms of thinking the API does not stream, then 600 ms of tool input. The 280
  // characters of input could hold all 200 tokens, so the characters do not give the thinking away.
  on('turn.step', async function* () {
    await wait(300)
    yield START
    await wait(600)
    yield { kind: 'tool', index: 1, id: 'c1', name: 'Bash' }
    yield { kind: 'input', index: 1, json: 'x'.repeat(140) }
    await wait(600)
    yield { kind: 'input', index: 1, json: 'x'.repeat(140) }
    yield { kind: 'stop', stopReason: 'tool_use', usage: { ...USAGE, output_tokens: 200 } }

    return RESULT
  })
  const written: number[] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value as number)

    return { value: { isSet: true, version: 2 } }
  })

  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await wait(20)

  // 200 tokens over 1.2 s plus the 100 ms tail. Over the tool input alone it would read 286.
  const last = written.at(-1) as number
  expect(last).toBeGreaterThan(140)
  expect(last).toBeLessThan(160)
})

test('a reply that arrives all at once is timed over the whole request', async ($, on) => {
  on('turn.step', async function* () {
    await wait(1000)
    yield START
    yield { kind: 'text', index: 0, text: 'x'.repeat(400) }
    yield { kind: 'stop', stopReason: 'end_turn', usage: { ...USAGE, output_tokens: 100 } }

    return RESULT
  })
  const written: number[] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value as number)

    return { value: { isSet: true, version: 2 } }
  })

  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await wait(20)

  // 100 tokens over the 1 s request. Over the instant it took to arrive it would read about 1000.
  const last = written.at(-1) as number
  expect(last).toBeGreaterThan(85)
  expect(last).toBeLessThan(105)
})

test('a token count the clock cannot explain is never shown, and the reply still streams', async ($, on) => {
  const chunks: TurnStepChunk[] = [
    { kind: 'text', index: 0, text: 'hello' },
    { kind: 'text', index: 0, text: '' },
    { kind: 'stop', stopReason: 'end_turn', usage: { ...USAGE, output_tokens: 1e12 } },
  ]
  on('turn.step', async function* () {
    await wait(600)
    yield chunks[0]!
    await wait(600)
    for (const chunk of chunks.slice(1)) yield chunk

    return RESULT
  })
  const written: unknown[] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value)

    return { value: { isSet: true, version: 2 } }
  })

  const seen: TurnStepChunk[] = []
  for await (const chunk of $.turn.step(STEP)) seen.push(chunk)
  await wait(20)

  expect(seen).toEqual(chunks)
  // Only the live estimate of the 5 characters (2 tok/s) was written: the absurd exact figure was not.
  expect(written).toEqual([2])
})

test('a reply streams through when the state cannot be written', async ($, on) => {
  on('turn.step', async function* () {
    await wait(600)
    for (const chunk of CHUNKS) yield chunk

    return RESULT
  })
  on('state.get', () => {
    throw new Error('state is down')
  })
  on('state.set', () => {
    throw new Error('state is down')
  })

  const seen: TurnStepChunk[] = []
  for await (const chunk of $.turn.step(STEP)) seen.push(chunk)
  await wait(20)

  expect(seen).toEqual(CHUNKS)
})

for (const bad of [Number.POSITIVE_INFINITY, Number.NaN, -5, 0, 1e9, '87', { speed: 87 }]) {
  test(`the spinner line is left alone when the stored speed is ${String(bad)}`, async ($, on) => {
    let suffix = ''
    on('state.get', () => ({ value: { value: bad, version: 1 } }))
    on('ui.render', ($, e) => {
      if (e.component === 'Spinner') suffix = e.props.suffix
      const { Text } = $.ui.resolve(e)

      return <Text>engine</Text>
    })

    const ui = await $.ui.mount(SPINNER)
    expect(suffix).toBe('…')
    await ui.unmount()
  })
}

test('a new turn clears the last turn\'s speed', async ($, on) => {
  on('turn.start', () => ({ turnId: 't2' }))
  const written: unknown[] = []
  on('state.get', () => ({ value: { value: 87, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push(e.value)

    return { value: { isSet: true, version: 2 } }
  })

  await $.turn.start({ text: 'hi', turnId: 't2' })
  await wait(20)

  expect(written).toEqual([null])
})

test('a subagent\'s turn leaves the main speed alone and clears its own', async ($, on) => {
  on('turn.start', () => ({ turnId: 't3' }))
  const written: unknown[] = []
  on('state.get', () => ({ value: { value: 87, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push([e.key, e.id, e.value])

    return { value: { isSet: true, version: 2 } }
  })

  await $.turn.start({ text: 'hi', turnId: 't3', agentId: 'a1' })
  await wait(20)

  expect(written).toEqual([['agents', 'a1', null]])
})

const CLOSING = {
  plugin: 'toks',
  component: 'TurnDuration',
  requestId: 'line',
  surface: 'terminal',
  props: { word: 'Sautéed', durationMs: 16_000 },
} as const

// Mounts a turn's closing line over a stored list of turns and answers the word it was drawn with.
async function closingWord($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], stored: unknown): Promise<string> {
  let word = ''
  on('state.get', (_$, e) => ({ value: { value: e.key === 'turns' ? stored : null, version: 1 } }))
  on('ui.render', ($, e) => {
    if (e.component === 'TurnDuration') word = e.props.word
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  const ui = await $.ui.mount(CLOSING)
  await ui.unmount()

  return word
}

test('a turn\'s closing line carries that turn\'s average speed', async ($, on) => {
  const stored = [
    { durationMs: 4_000, rate: 40 },
    { durationMs: 16_000, rate: 87 },
    { durationMs: 90_000, rate: 120 },
  ]

  expect(await closingWord($, on, stored)).toBe('Sautéed at 87 tok/s')
})

test('a closing line of a turn the mod did not measure is the engine\'s own', async ($, on) => {
  expect(await closingWord($, on, [{ durationMs: 60_000, rate: 87 }])).toBe('Sautéed')
})

for (const bad of [null, 'turns', [{ durationMs: 16_000, rate: Number.NaN }], [{ durationMs: '16000', rate: 87 }], [null, 7]]) {
  test(`a closing line is left alone when the stored turns are ${JSON.stringify(bad)}`, async ($, on) => {
    expect(await closingWord($, on, bad)).toBe('Sautéed')
  })
}

test('a finished turn stores its tokens over the time its requests took', async ($, on) => {
  on('turn.start', () => ({ turnId: 't1' }))
  on('turn.complete', () => ({ text: 'hello world' }))
  on('turn.step', async function* () {
    await wait(600)
    yield CHUNKS[1]!
    yield CHUNKS[3]!

    return RESULT
  })
  const stored: unknown[] = []
  on('state.get', (_$, e) => ({ value: { value: e.key === 'turns' ? [] : null, version: 1 } }))
  on('state.set', (_$, e) => {
    if (e.key === 'turns') stored.push(e.value)

    return { value: { isSet: true, version: 2 } }
  })

  await $.turn.start({ text: 'hi', turnId: 't1' })
  // Two requests of 120 tokens and about 600 ms each; the wait between them is a tool's, not the model's.
  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await wait(400)
  for await (const _chunk of $.turn.step(STEP)) {
    // drain
  }
  await $.turn.complete({ answer: 'hello world', durationMs: 5_000, isAborted: false, turnId: 't1', reason: 'answer' })
  await wait(20)

  expect(stored.length).toBe(1)
  const [turn] = stored[0] as { durationMs: number; rate: number }[]
  expect(turn!.durationMs).toBe(5_000)
  // 240 tokens over about 1.2 s. Over the turn's 5 s wall clock it would read 48.
  expect(turn!.rate).toBeGreaterThan(170)
  expect(turn!.rate).toBeLessThan(205)
})

test('a subagent\'s turn stores no average', async ($, on) => {
  on('turn.start', () => ({ turnId: 't1' }))
  on('turn.complete', () => ({ text: '' }))
  const stored: unknown[] = []
  on('state.get', (_$, e) => ({ value: { value: e.key === 'turns' ? [] : null, version: 1 } }))
  on('state.set', (_$, e) => {
    if (e.key === 'turns') stored.push(e.value)

    return { value: { isSet: true, version: 2 } }
  })

  await $.turn.start({ text: 'hi', turnId: 't1', agentId: 'a1' })
  await $.turn.complete({ answer: '', durationMs: 5_000, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer' })
  await wait(20)

  expect(stored).toEqual([])
})

test('a closing line of a turn without an average does not borrow a neighbour\'s', async ($, on) => {
  const stored = [
    { durationMs: 16_900, rate: 87 },
    { durationMs: 16_000, rate: null },
  ]

  expect(await closingWord($, on, stored)).toBe('Sautéed')
})

test('a turn with no measured request is stored without an average', async ($, on) => {
  on('turn.start', () => ({ turnId: 't1' }))
  on('turn.complete', () => ({ text: '' }))
  const stored: unknown[] = []
  on('state.get', (_$, e) => ({ value: { value: e.key === 'turns' ? [] : null, version: 1 } }))
  on('state.set', (_$, e) => {
    if (e.key === 'turns') stored.push(e.value)

    return { value: { isSet: true, version: 2 } }
  })

  await $.turn.start({ text: 'hi', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 5_000, isAborted: false, turnId: 't1', reason: 'answer' })
  await wait(20)

  expect(stored).toEqual([[{ durationMs: 5_000, rate: null }]])
})

test('a subagent\'s reply is measured into its own speed, not the main one', async ($, on) => {
  on('turn.step', async function* () {
    await wait(600)
    yield { kind: 'text', index: 0, text: 'x'.repeat(200) }
    await wait(600)
    yield { kind: 'text', index: 0, text: 'x'.repeat(200) }
    yield { kind: 'stop', stopReason: 'end_turn', usage: { ...USAGE, output_tokens: 100 } }

    return RESULT
  })
  const written: [unknown, unknown, unknown][] = []
  on('state.get', () => ({ value: { value: null, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push([e.key, e.id, e.value])

    return { value: { isSet: true, version: 2 } }
  })

  for await (const _chunk of $.turn.step({ ...STEP, agentId: 'a1' })) {
    // drain
  }
  await wait(20)

  expect(written.length).toBeGreaterThan(0)
  for (const [key, id] of written) expect([key, id]).toEqual(['agents', 'a1'])
  // 100 tokens over 600 ms of streaming plus the 100 ms tail.
  const last = written.at(-1)![2] as number
  expect(last).toBeGreaterThan(125)
  expect(last).toBeLessThan(155)
})

test('a subagent\'s finished turn clears its speed', async ($, on) => {
  on('turn.complete', () => ({ text: '' }))
  const written: unknown[] = []
  on('state.get', () => ({ value: { value: 87, version: 1 } }))
  on('state.set', (_$, e) => {
    written.push([e.key, e.id, e.value])

    return { value: { isSet: true, version: 2 } }
  })

  await $.turn.complete({ answer: '', durationMs: 5_000, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer' })
  await wait(20)

  expect(written).toEqual([['agents', 'a1', null]])
})

const AGENT: AgentInfo = {
  id: 'a1',
  description: 'review',
  type: 'general-purpose',
  status: 'running',
  kind: 'local_agent',
  taskStatus: 'running',
  label: 'Fetching the PR head',
  startTime: 0,
  cwd: '.',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: true,
}

// Mounts an agent's row over a stored speed and answers the label it was drawn with.
async function agentLabel(
  $: Parameters<TestBody>[0],
  on: Parameters<TestBody>[1],
  stored: unknown,
  status: 'running' | 'idle' = 'running',
): Promise<string> {
  let label = ''
  on('state.get', (_$, e) => ({ value: { value: e.key === 'agents' && e.id === 'a1' ? stored : null, version: 1 } }))
  on('ui.render', ($, e) => {
    if (e.component === 'AgentRow') label = e.props.label
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  // The drawing's id is not the agent's: the speed is stored under the agent's id.
  const ui = await $.ui.mount({ plugin: 'toks', component: 'AgentRow', requestId: 'row-7', surface: 'terminal', props: { ...AGENT, status, rowIds: ['a1'], isHidden: false } })
  await ui.unmount()

  return label
}

test('a running subagent\'s row carries its speed before what it is doing', async ($, on) => {
  expect(await agentLabel($, on, 98)).toBe('98 tok/s · Fetching the PR head')
})

test('a subagent\'s row without a speed is the engine\'s own', async ($, on) => {
  expect(await agentLabel($, on, null)).toBe('Fetching the PR head')
})

test('an idle subagent\'s row shows no speed', async ($, on) => {
  expect(await agentLabel($, on, 98, 'idle')).toBe('Fetching the PR head')
})

for (const bad of [Number.NaN, -5, 1e9, '98']) {
  test(`a subagent's row is left alone when its stored speed is ${String(bad)}`, async ($, on) => {
    expect(await agentLabel($, on, bad)).toBe('Fetching the PR head')
  })
}
