---
name: user-story-mapping
description: 'Create or refine a user story map from existing product briefs, research, requirements, or backlogs. Use for user story mapping, story maps, release slicing, prioritizing user journeys, and identifying gaps in product requirements.'
argument-hint: 'Provide the product context and source material to map'
---

# User Story Mapping

Turn existing product input into a shared, outcome-oriented view of the user journey, its stories, and useful delivery slices. Keep the map grounded in the supplied material; make uncertainty visible instead of filling gaps with invented requirements.

## When to Use

- Organize requirements, research findings, or backlog items into a user story map.
- Refine an incomplete map or assess whether its release slices deliver coherent user value.
- Identify missing journey steps, unanswered questions, assumptions, and dependencies.

## Procedure

1. **Inspect the input.** Identify the product or feature, intended users, stated outcomes, constraints, and source material. If essential context is absent, ask a small number of focused questions. If useful work can proceed without an answer, mark the gap and continue without guessing.
2. **State the map's frame.** Summarize the target user or actor, the goal they are trying to achieve, the journey's start and finish, and any explicit boundaries. Distinguish facts from assumptions and open questions.
3. **Build the backbone.** Arrange the user's major activities in end-to-end chronological order. Under each activity, list the tasks or steps the user takes. Describe user behavior and intent, not system components or implementation layers.
4. **Place stories under the tasks.** Convert supplied backlog items or requirements into concise user-centered stories where their user, need, and benefit are supported by the input. Preserve important distinctions and trace each story to its source when possible. Keep unresolved or non-user-facing items in a separate notes area rather than forcing them into the journey.
5. **Order within each task.** Preserve any priority and sprint assignment provided in the source. When stories have sprint assignments, use those assignments to order them; do not reassign them. Keep stories without a sprint assignment in a clearly marked unscheduled group rather than inferring a sprint. If the source has no priorities, do not invent a priority order.
6. **Map sprint slices.** Show each existing sprint assignment as a fixed slice across the journey. Assess whether each sprint forms a coherent, testable user outcome rather than grouping work solely by component or team. Do not change assignments to make a slice look coherent; report gaps or risks and present any suggested reassignment separately for approval. Do not call a slice an MVP unless it provides a viable end-to-end result for the stated goal.
7. **Surface gaps and dependencies.** Call out missing steps, unclear actors or outcomes, assumptions, dependencies, risks, and questions that could change scope or ordering. Separate confirmed information from recommendations.
8. **Validate the map.** Check that the backbone forms a plausible user journey; each story belongs under a task; the map preserves important source requirements; each proposed slice delivers recognizable user value; and uncertainty is visible. Revise or state what prevents a reliable map.

## Output

Use a compact Markdown table or nested outline that preserves the hierarchy:

- **Activity**: major user goal or phase, in journey order.
- **Task**: a step the user takes within that activity.
- **Story**: an individual need or behavior, ordered by priority under its task.
- **Sprint slice**: the existing sprint containing the story, with its intended user outcome or any coherence gap. Keep unscheduled stories separate.

Follow the map with concise sections for the frame, assumptions and open questions, dependencies or risks, and source traceability when sources are available. If the source material is too thin to support stories or slices, return the partial map and clearly identify the decisions needed to complete it.

## Quality Checks

- The map describes a user journey and outcomes, not a feature list or system architecture.
- Activities, tasks, and stories are distinct levels of detail and are ordered meaningfully.
- Story wording and priorities do not add unsupported facts; proposals are labeled.
- Slices cross the journey and provide coherent user value.
- Gaps, assumptions, dependencies, and source links are easy to distinguish from confirmed requirements.