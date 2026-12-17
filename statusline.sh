#!/usr/bin/env bash
# claude-toks: a Claude Code status line with the turn timer, the output tokens
# of the turn and the output speed, written like Claude Code's own spinner line:
#   1m 12s · ↓ 4.9k tokens · 87 tok/s
#
# Claude Code gives no speed field, and its spinner line cannot be changed, so
# this reads the session transcript: each request is logged when it is sent
# ("api-request", id + timestamp) and each reply block carries that id
# ("requestRef"), its end time and the reply's output token count. Speed is the
# turn's output tokens over the time its requests took, so it includes each
# wait for the first token. A reply still streaming is not in the transcript
# yet: its tokens show up when it completes.
set -u

transcript=$(jq -r '.transcript_path // empty' 2>/dev/null)
[[ -n $transcript && -r $transcript ]] || exit 0

# The tail bounds the work on long sessions. A turn that started before it
# shows the speed of the latest requests only.
line=$(tail -n 2000 -- "$transcript" 2>/dev/null | jq -rRn --argjson now "$(date +%s.%N)" '
  def secs: (.[0:19] + "Z" | fromdateiso8601) + ((.[20:23] | tonumber? // 0) / 1000);
  def clock: (. | floor) as $s
    | if $s >= 3600 then "\($s / 3600 | floor)h \($s % 3600 / 60 | floor)m"
      elif $s >= 60 then "\($s / 60 | floor)m \($s % 60)s"
      else "\($s)s" end;
  def count: if . >= 1000 then "\(. / 100 | round / 10)k" else "\(.)" end;
  def speed: if length == 0 then null else ((map(.tok) | add) / (map(.dur) | add) | round) end;
  # A prompt the user typed: not a tool result, not a harness note.
  def prompt: .type == "user" and (.isMeta | not) and (.isSidechain | not)
    and (.message.content | if type == "array" then all(.[]; .type != "tool_result") else type == "string" end);
  reduce (inputs | fromjson? | select(type == "object")) as $e ({sent: {}, got: {}, start: null, done: null};
    if $e.type == "api-request" and $e.id and $e.timestamp then
      .sent[$e.id] = ($e.timestamp | secs)
    elif $e.type == "assistant" and $e.requestRef and $e.timestamp and ($e.isSidechain | not) then
      ($e.timestamp | secs) as $t
      | .got[$e.requestRef] = {end: $t, tok: ($e.message.usage.output_tokens // 0)}
      | .done = (if $e.message.stop_reason == "end_turn" then $t else null end)
    elif ($e | prompt) and $e.timestamp then
      # Esc is logged as a prompt: it ends the turn, it does not start one.
      if ($e.message.content | if type == "array" then (.[0].text // "") else . end | startswith("[Request interrupted"))
      then .done = ($e.timestamp | secs)
      else .start = ($e.timestamp | secs) | .done = null end
    else . end)
  | .sent as $sent | .start as $start | .done as $done
  | [.got | to_entries[]
     | select($sent[.key] != null)
     | {end: .value.end, tok: .value.tok, dur: (.value.end - $sent[.key])}
     | select(.dur > 0 and .tok > 0)]
  | sort_by(.end)
  | if $start == null then
      (.[-20:] | speed) as $s | if $s == null then empty else "↓ \($s) tok/s" end
    else
      map(select(.end >= $start)) as $turn
      | "\((($done // $now) - $start) | clock) · ↓ \($turn | map(.tok) | add // 0 | count) tokens"
        + (($turn | speed) as $s | if $s == null then "" else " · \($s) tok/s" end)
    end
' 2>/dev/null)

# Dim, like the footer hints under it.
[[ -n $line ]] && printf '\033[2m%s\033[0m\n' "$line"
exit 0
