.PHONY: check
check:
	pnpm install --frozen-lockfile
	pnpm check
