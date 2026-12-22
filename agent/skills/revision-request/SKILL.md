---
name: revision-request
description: Use when a result starts with '수정 요청:' (the user rejected the proposal and asked for a change).
---
# The user asked for a change

## Read
- The request sentence and the tasks the user chose to keep (they are now protected by code).
- Reuse what you already read in this run. Read again only what the request makes relevant (for example a task you had not looked at).

## Judge
- Follow the request. Do not repeat the refused suggestion in other words.
- Something else must give way. Choose it with the give-up reasoning of the system prompt, among tasks that are not protected.
- If keeping the request leaves the plan short (stillShortMinutes), or goes against another preference of the user, say so plainly.

## Act
- Resubmit the same kind of proposal as before (submit_priorities for a plan), then apply_plan once.
- The summary states what is kept as requested, what is reduced instead, and why.
