# Setup steps for Grant

Numbered steps for the accounts and secrets only you can create. Claude asks for each one when
the build reaches it, so you don't need to do these in advance. Each step says where to click and
what to paste where. **Never paste a secret into chat**; add it as a GitHub secret.

_Status: steps are written out in full as each phase reaches them._

1. **Cloudflare account + Pages project** (needed for PR previews, Phase 1).
2. **Supabase account with `prod` and `staging` projects in London** (Phase 3).
3. **Resend + DNS records at GoDaddy for `mail.grantrogerswellness.com`** (Phase 3).
4. **Calendly personal access token** (Phase 6).
5. **Remaining GitHub secrets**: VAPID keys, age public key, smoke account, `BILLING_TOKEN`
   (optional, for the minutes reporter) (Phases 6–7).
6. **CNAME at GoDaddy: `app` → `<project>.pages.dev`** (Phase 7, at release).
