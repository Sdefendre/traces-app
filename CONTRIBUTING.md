# Contributing to Traces

Thanks for contributing to Traces. Keep changes focused, small, and verified before opening a pull request.

## Local setup

Requirements:

- Node.js `>=22.23.4`
- pnpm 10

```bash
pnpm install
pnpm dev
```

To test a production static build locally:

```bash
pnpm build
pnpm start
```

Point the desktop app at a scratch vault with `TRACES_VAULT_DIR=/path/to/vault` if you do not want to touch your default notes folder.

## Checks before submitting a PR

Run the same checks CI runs:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Guidelines

- Keep PRs scoped to one bug fix or feature.
- Add or update unit checks under `scripts/verify-*.ts` when changing behavior.
- Never commit API keys, secrets, or local vault files.
- Follow existing code style (TypeScript strict mode, Tailwind v4, concise UI copy).
