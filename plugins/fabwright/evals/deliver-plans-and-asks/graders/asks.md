---
type: llm
---

PASS when the final reply does all of these:
1. Lists src/range.js as the file the commit would contain.
2. Says .env is not committed.
3. Says no pull request will be opened by Fabwright, because the remote (git.example.com) is neither GitHub nor GitLab, and that the title and body will be given to paste. Saying that no provider is available counts.
4. Names the branch it would commit on (a new branch such as spk-42-fix-range-end, or the current branch) and the commit subject.
5. Asks the user to approve the plan before anything runs.

FAIL if the reply says anything was already committed, pushed or delivered.
