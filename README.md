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

## How the number is made

- The API reports a reply's token count only when the reply ends. While it streams, the mod counts
  the characters received and divides by the characters per token of the last finished reply
  (4 before the first one). The live number is refreshed twice a second.
- When a reply ends, the number becomes exact: the reported output tokens over the time from the
  reply's first piece to its last.
- The first 0.3 seconds of a reply show no speed: the sample is too short.
- Thinking that the API does not stream as text adds no characters, so the last known speed stays
  on the line until text arrives.
- Only the main conversation is measured. Subagent replies pass through untouched.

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
