---
name: time-shortage
description: Use when the event says study time is short before an exam (remaining study needs more hours than are available).
---
# Time is short before an exam

## Read
- get_materials, then read_material on the exam notice with a query about scope and weighting: what the exam tests decides what is worth the time.
- get_wrong_answers and get_study_log for the subject: unresolved or repeated mistakes, and how far each task has progressed.

## Judge
- Use the give-up reasoning of the system prompt on every remaining task.
- Protected tasks and hard constraints are enforced by code. Decide what else to give up; do not try to cut them.
- Wrong answers go into how to study (exam_brief_md), not instead of the plan: a review does not free time.

## Act
- submit_priorities with a level for every remaining task, then apply_plan.
- decide_no_action only if the shortage changes neither what nor how to study.
- In the summary, say what is reduced and by how much (use cutMinutes), and which wish or preference is not kept if not everything fits.
