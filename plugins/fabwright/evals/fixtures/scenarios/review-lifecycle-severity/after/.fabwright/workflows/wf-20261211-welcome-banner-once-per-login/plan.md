# Plan: Welcome banner once per login

## Summary
`createWelcome` in `src/welcome.js` shows the banner on every auth event that has a user, token refreshes included. Remember the id of the last welcomed user and skip the banner when it has not changed. Cover it in `test/welcome.test.js`.

## Tasks
| ID | Title | Role | Depends on | Scope |
|---|---|---|---|---|
| T1 | Show the welcome banner once per login | backend-worker | none | src/welcome.js, test/welcome.test.js |
