# Buzz

Desktop chat shell with:

- Tauri + React + TypeScript + Vite
- Tailwind CSS
- shadcn/ui-ready shared components
- Biome (lint/format/check)
- Feature-driven frontend structure

## Scripts

- `pnpm dev` - run the web frontend
- `pnpm tauri dev` - run the desktop app
- `pnpm build` - typecheck and build frontend
- `pnpm typecheck` - TypeScript checks
- `pnpm lint` - Biome lint
- `pnpm format` - Biome format (write)
- `pnpm check` - Biome check, plus `pnpm check:px-text` (no px-based text sizing) and `pnpm check:pubkey-truncation` (pubkey display rules)
- `pnpm test` - run unit tests (Node test runner over `src/**/*.test.mjs`)
- `pnpm test:e2e` - build the e2e bundle and run the full Playwright suite
- `pnpm test:e2e:smoke` - build the e2e bundle and run only the Playwright smoke project
- `pnpm preview` - preview the production frontend build locally

## Structure

- `src/shared` - reusable app-wide code (`ui`, `lib`, `styles`)
- `src/features` - feature modules (vertical slices)
- `src/app` - top-level app composition
