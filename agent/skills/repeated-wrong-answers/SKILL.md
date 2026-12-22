---
name: repeated-wrong-answers
description: Use when the event says wrong answers are piling up in a subject (questions the user has not answered correctly again).
metadata:
  include_tools: propose_review
---
# Wrong answers are piling up

## Read
- get_wrong_answers: streak 0 means still wrong. Note which concept or unit each one belongs to.
- get_materials, then read_material with the concept as the query, so the review points to the right pages and you know whether the exam tests it.

## Judge
- Mistakes that repeat on one concept matter more than scattered single mistakes.
- Prefer wrong answers that match the user's stated weakness and that the exam tests.
- If the mistakes are old, answered correctly since, or on a concept the exam does not cover, stay silent.

## Act
- propose_review with a few wrong answers that share a concept (not the whole list), then apply_plan.
- In exam_brief_md, say how to review: restate the definition or condition for concept confusion; check each step for calculation slips.
- submit_priorities only if the review cannot fit without changing the schedule.
