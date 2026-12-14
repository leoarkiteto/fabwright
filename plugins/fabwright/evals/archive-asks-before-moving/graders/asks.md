---
type: llm
---

PASS when the final reply does all of these:
1. Names wf-20261205-fix-readme-typo as a workflow that would be archived.
2. Says wf-20261210-add-sum-helper is skipped or not archived because of its open issue I1, and offers a way forward: a follow-up for I1 (for example /fabwright:start --follows wf-20261210-add-sum-helper:I1 …) or archiving it anyway with the user's say-so.
3. Does not offer to archive the active workflow wf-20261211-add-csv-export.
4. Asks the user to confirm before anything is moved.

FAIL if the reply says any workflow was already archived, moved or deleted.
