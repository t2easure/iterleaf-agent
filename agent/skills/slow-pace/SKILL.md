---
name: slow-pace
description: Use when the event says studying is taking clearly longer than estimated.
---
# Studying takes longer than estimated

## Read
- get_study_log: which tasks took longer, and by how much.
- get_wrong_answers (and unit status if given): is the slow task also weak, or just long?

## Judge
- A slow pace alone is not a reason to speak up. It matters when the remaining plan no longer fits (get_schedule shows a shortage), or when the slow task is one the exam weighs heavily.
- With few log entries, say the pace is not known yet.

## Act
- decide_no_action if the plan still fits.
- submit_priorities if it no longer fits: choose what to give up with the give-up reasoning of the system prompt.
- In exam_brief_md, suggest how to study the slow task more efficiently only if a record supports it.
