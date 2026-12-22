---
name: unit-progress-vs-accuracy
description: Use whenever get_learner_profile returns unit_status, or the event says a unit has high progress but low quiz accuracy.
metadata:
  include_tools: propose_review propose_test
---
# Progress is not understanding

Progress shows how much was studied, not how well it is understood.

## Read
- unit_status from get_learner_profile: for each unit, progress, quiz accuracy, number of questions, unresolved wrong answers. Include finished units.
- get_wrong_answers for the units in doubt.

## Judge
- A finished unit with clearly lower accuracy than the subject, or with many unresolved wrong answers, may need review.
- An unfinished unit whose questions are already answered well may need less time.
- Accuracy is a hint, not proof. With no quiz record or fewer than 5 questions, say it is not known yet. Even with 5 or more, weigh it with the number of questions and the wrong answers. Never cut a unit or call it weak from accuracy alone.

## Act
- Use this for which units and wrong answers to review, how to study each unit, priorities, and whether to speak up.
- When time is short, also say in exam_brief_md which units to focus on inside review tasks and why (cite 'units').
- propose_review: unresolved wrong answers in those units matter more than the schedule; pick them.
- propose_test: studied units clearly need checking (finished but low accuracy, or unresolved wrong answers) and time is not short. It prepares a short self-check from the user's earlier questions in those units. If every unit looks fine or records are thin, do not.
