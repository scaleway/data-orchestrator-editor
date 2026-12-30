---
"@openworkflowspec/diagram-editor": minor
---

Structural drag-and-drop for task nodes (SAA-629): dragging a task mutates the workflow model — reorder within a list, move between lists and containers, move containers with their subtree, drop on a fork for a new branch — and the canvas is rebuilt by a full auto-layout. Feedback shows an insertion line between siblings, a halo on the hovered destination container and a not-allowed cursor over impossible drops. Cross-scope moves cut references that would dangle (switch cases, task-level `then` fields) and list each cut in an inline, dismissible banner naming the owning tasks. Moves land in undo history; dragging is disabled in read-only mode, while content is stale, while a task draft holds unsaved changes, or when several nodes are selected.
