# Agent Guidelines

## UI copy

- Cut taglines, helper text and secondary labels. If a screen needs them to make sense, fix the layout. Exception: keep legal, consent, pricing, accessibility and error text.

## Scope and complexity

- Before adding complexity for a speculative or very unlikely race condition or security edge case, explain the concrete failure mode, how likely it is, and the complexity cost, and get Steve's OK. Don't silently expand scope for theoretical robustness. Exception: real risks to payments, auth/login, and private user data get fixed without waiting.

## Front-end

- Use the modern-web-guidance skill for front-end, CSS, HTML, and browser-API work.

## Merge rules

- Never merge a PR while any check is pending or failing.
- Never use `gh pr merge --auto` or `--admin` to get around checks.
- PRs that touch CSP, auth, the proxy/middleware, or loosen security test expectations need Steve's explicit approval to merge; an instruction like 'make CI pass' or 'deploy it' is not approval.
