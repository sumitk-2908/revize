# Phase 1 browser review

Run from `frontend/` on `staging`. Start the local app with `npm run dev` using the staging public settings in `.env.local`. Keep the deployed staging site on the previous version until review is complete.

In a second PowerShell terminal, install Chromium once with `npx playwright install chromium`. Run `npm run review:ui -- --guest` for public home, More, command palette and analytics coverage. No credentials are needed. The full run also checks the upload form and three admin routes.

For the full run, save sessions once with the commands below. In each browser, sign in with a dedicated test account, finish any MFA and onboarding, return to the home page and close the window. Use the same account on both sites for each role. Refresh expired sessions by repeating the sign-in. The upload check expects Applied Mathematics in the catalogue.

```powershell
New-Item -ItemType Directory -Force artifacts/ui-review/auth
foreach ($role in 'student','admin') {
  Write-Host "Sign in as $role on staging, then locally"
  npx playwright open --save-storage="artifacts/ui-review/auth/before-$role.json" https://revize-staging.vercel.app
  npx playwright open --save-storage="artifacts/ui-review/auth/after-$role.json" http://localhost:3000
}
npm run review:ui
Invoke-Item artifacts/ui-review/phase-1/index.html
```

Open the guest report with `Invoke-Item artifacts/ui-review/phase-1-guest/index.html`. Use the screen, role, theme and viewport menus, then compare side by side, drag the slider or inspect the red pixel differences. Differences over 16 levels in any RGB channel are highlighted. Changed pixels are for human review. Failed UI checks exit nonzero. Only use reports from completed captures.

For quick iterations against the same complete baseline, append `--after-only` to the guest command or use `npm run review:ui -- --after-only` for signed-in captures. Repeat the full comparison when staging, accounts or test data change.

Set `UI_BEFORE` and `UI_AFTER` to override the two origins, and sign in on the matching origins. For offline guest checks against local builds using the CI placeholder variables, the runner serves empty catalogue and analytics responses. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an installed Chromium executable.

The runner uses isolated Playwright contexts, skips global account seeding, blocks service workers and blocks browser writes except the read-only admin statistics RPC. It never submits forms. Store session files like passwords. Keep the entire ignored `artifacts/ui-review/` directory private and remove expired sessions when done.
