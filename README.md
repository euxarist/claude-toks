# claude-toks

A status line for Claude Code that shows how fast the model is writing, next to the turn timer and
the tokens of the turn, in the style of Claude Code's own spinner line:

```
1m 12s · ↓ 4.9k tokens · 87 tok/s
```

- `1m 12s`: how long the current turn has run. It stops when the turn ends or you press Esc.
- `↓ 4.9k tokens`: output tokens of the turn's completed replies.
- `87 tok/s`: those tokens over the time their requests took, so each wait for the first token
  counts.

Claude Code has no speed field and its spinner line cannot be changed, so the script reads the
session transcript, where every request is logged with the time it was sent and every reply with
its end time and token count. A reply that is still streaming is not in the transcript yet: its
tokens are added when it completes. Nothing leaves your machine and no API tokens are used.

It needs `bash` and [jq](https://jqlang.org/).

## Setup

1. Link the script into your Claude Code folder:

   ```sh
   ln -s "$PWD/statusline.sh" ~/.claude/statusline.sh
   ```

2. Add this to your Claude Code settings (`~/.claude/settings.json`):

   ```json
   "statusLine": {
     "type": "command",
     "command": "bash \"$HOME/.claude/statusline.sh\"",
     "refreshInterval": 1
   }
   ```

   `refreshInterval` runs the script once a second so the timer moves while a turn runs. Leave it
   out to update only when a reply arrives.

The line appears under the prompt as soon as the settings are saved.

## Limits

- The script reads the last 2000 lines of the transcript. A turn that started before that shows
  only the speed of the latest requests.
- The transcript format is internal to Claude Code and may change between versions. This was
  written against 2.1.351.
