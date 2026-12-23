# claude-toks

A Claude Code mod that shows how fast the model is writing, in tokens per second, on the spinner
line while a reply streams:

```
Sauteing… 87 tok/s (12s · ↓ 300 tokens)
```

Claude Code draws the word, the timer and the token count itself. The mod adds the speed after the
ellipsis and changes nothing else.

Each running subagent's row in the agent list under the prompt carries its own speed before what
it is doing:

```
○ code-review  98 tok/s · Fetching the PR head      34s · ↓ 60.1k tokens
```

When a turn ends, the line that closes it carries the turn's average:

```
✻ Sautéed at 87 tok/s for 16s · done 7:25 a.m.
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install toks --marketplace euxarist/claude-toks
```

Answer `y` to add the marketplace, then pick a scope. From a shell instead:

```sh
claude plugin install toks --marketplace euxarist/claude-toks
```

It needs a Claude Code build with mods (written against 2.1.351) and works on every platform
Claude Code runs on.

A mod is loaded when a session starts. Sessions that were already open when you installed it may
need a restart before the speed shows. To update or remove it later, from a shell:

```sh
claude plugin update toks
claude plugin uninstall toks
```

An update also needs a restart of open sessions to apply.

## How the number is made

- The API reports a reply's token count only when the reply ends. While it streams, the mod counts
  the characters received and divides by the characters per token of the last finished reply
  (4 before the first one). A reply whose ratio falls outside 3 to 6 is not learned from: it had
  tokens that never streamed as characters. The live number is refreshed twice a second.
- When a reply ends, the number becomes exact: the reported output tokens over the time the model
  spent writing them, plus a 100 ms tail allowance to line up with the provider's generation
  timer, which ends slightly after the last chunk. The clock starts at the first thing the stream
  sends, the marker that opens the reply. That marker comes before any thinking the API does not
  stream, so hidden thinking is timed along with the tokens it produced, and the wait for the
  reply to start is not counted. A reply that arrives in under half a second from its marker is
  timed over the whole request instead.
- The first half second of streaming shows no speed: the sample is too short.
- Thinking that the API does not stream as text adds no characters, so the last known speed stays
  on the line until text arrives. A live estimate made without the hidden tokens' time is
  replaced by the exact figure when the reply ends.
- Subagents are measured the same way, each on its own: their speed goes on their row, never on
  the spinner line or into a turn's average, and each learns its own characters per token. A
  subagent's speed is cleared when its turn starts and when it ends, and an idle one shows none.
- A new turn clears the number: the last turn's speed says nothing about the request the new one
  is waiting on.
- A turn's average is all the output tokens of its requests over the time the model spent writing them.
  Time spent running tools between requests is left out, so the average is the model's speed, not
  the turn's token count over the `16s` beside it. A turn with no measured request (an interrupt
  before any reply ended, or a turn from before the mod loaded) keeps Claude Code's own line.
- The closing line gives a mod only its word and the turn's length, so the average is written
  into the word (`Sautéed at 87 tok/s`) and each line finds its turn by that length. The last 500
  turns are remembered.

## What it cannot break

The mod sits in the path of every reply, so it is written to stay out of the way:

- Every piece of a reply is passed on untouched. The measuring runs in its own guarded block, so
  an error in it skips one sample and never interrupts the reply.
- Only a whole number from 1 to 100,000 is ever shown. A missing or impossible token count, a
  clock that went wrong, or a stored value of the wrong kind leaves the spinner line as Claude
  Code drew it.
- If the mod's stored speed cannot be read or written, the reply still streams and the spinner
  line is left alone.
- It asks Claude Code for nothing but its own stored speed: no files, no network, no processes.

Nothing leaves your machine and no extra API tokens are used: the mod only watches the stream
Claude Code already receives.

## Development

```sh
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

The last line starts a session with the mod loaded from this folder.

## License

Public domain, under [the Unlicense](LICENSE).
