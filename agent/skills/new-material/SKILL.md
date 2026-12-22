---
name: new-material
description: Use when the event is a newly posted exam notice or lecture material.
metadata:
  include_tools: propose_review
---
# A new notice or material was posted

## Read
- get_materials, then read_material on the new material with a query. You cannot judge new information before reading the body.
- get_wrong_answers (and unit status if given) for the concept the material covers: does the user still get it wrong, or already handle it?

## Judge
- What does the material tell us that we did not know? Optional reading on a concept the user already handles changes nothing.
- A notice that changes the exam scope or weighting changes priorities even when time is not short.
- Extra examples on a concept with unresolved wrong answers are a reason to review those wrong answers now.

## Act
- Scope or weighting changed: the plan follows that first. submit_priorities with the affected tasks raised; unresolved wrong answers on the new scope go into how to study (exam_brief_md), not instead of the plan.
- Neither changed, but the material matches unresolved wrong answers on the same concept: propose_review with those wrong answers.
- The material changes neither the plan nor how to study: decide_no_action.
