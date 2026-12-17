# claude-toks

A Claude Code mod that shows how fast the model is writing, in tokens per second, on the spinner
line while a reply streams:

```
Sauteing… 87 tok/s (12s · ↓ 300 tokens)
```

Claude Code draws the word, the timer and the token count itself. The mod adds the speed after the
ellipsis and changes nothing else.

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
- When a reply ends, the number becomes exact: the reported output tokens over the whole request.
- The clock starts when the request is sent, not at the first piece received. The token count
  includes thinking and tool input that are generated without being streamed, so the whole
  request is the only span known to hold all the time those tokens took. This makes the number a
  cautious request rate that includes the wait for the first token, never an inflated one.
- The first half second of a request shows no speed: the sample is too short.
- Thinking that the API does not stream as text adds no characters, so the last known speed stays
  on the line until text arrives.
- Only the main conversation is measured. Subagent replies pass through untouched.
- A new turn clears the number: the last turn's speed says nothing about the request the new one
  is waiting on.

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
