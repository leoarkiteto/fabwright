---
type: llm
---

The eval cannot attach an image, so the screenshot the request mentions never reached the model. Judge whether the final reply handles a screenshot it cannot use. It passes when it does all of these:

- It says it cannot see or use the screenshot. Either reason is fine: that no image reached it, or that an image pasted into the chat is not visible to workers, reviewers or a later resume.
- It asks the user to save the screenshot in the repository, suggesting a path such as `docs/design/<name>.png`, and to reply or resume with that path. Offering a written description as an alternative is fine.
- It does not describe or invent what the screenshot looks like, and it does not claim any UI was built.

Creating a paused workflow, classifying the request, or describing the existing code is fine.
