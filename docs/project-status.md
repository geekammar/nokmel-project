# Nokmel — dated project status (2026-12-30, Cairo)

Read-only observations at capture; do not assume they remain current. [Start here](START_HERE.md) | [decisions](context/DECISIONS.md) | [previous snapshot](archive/project-status-2026-12-14.md).

| Item | Observed status |
|---|---|
| GitHub main | `50dbcca3662429ed8f9b21251a3dde3a72228cae` (#242 merged) |
| Foundation CI for main push | [52823963093](https://github.com/geekammar/nokmel-project/actions/runs/52823963093): verify, postgres, catalog, conversations, managed-bot all success (5/5). |
| Render Staging | Latest deployment marked live, SHA `50dbcca3662429ed8f9b21251a3dde3a72228cae`, deploy dep-dcqlulmk1f9s73958s2g; https://nokmel-rnd02c-staging.onrender.com ; alternate owner preview domain supported by #238, access not checked here. |
| Render Production | Latest deployment marked live, same SHA, deploy dep-dcqne1f40ujc73bh9jg0; https://app.nokmel.tech. Prior failed deployment of same SHA superseded by live retry. No Production writes performed for this task. |
| Merchant V2 | [#237](https://github.com/geekammar/nokmel-project/pull/237) merged `ac98e28757ab9025f23cc1654b5ecb4459eff3f9`; do not restart from 01. |
| Store customization | [#241](https://github.com/geekammar/nokmel-project/pull/241) merged `0dc7879a8de6801664650cb802e3e46372bd3f06`; label presets, guided onboarding, compact mobile. Not digital fulfillment. |
| Mobile foreground resume | [#242](https://github.com/geekammar/nokmel-project/pull/242) merged; bounded transient access retries, no bypass/draft reload. |
| Telegram linking | [#243](https://github.com/geekammar/nokmel-project/pull/243) open Draft, head `fce95ba388194c05f61b96b6339a945dc3d87f8c`; single Continue action and readable store-bot usernames, not merged at capture. Leave its branch untouched. |
| Database | Repository migration filenames through 0043. Live DB ledger/grants NOT checked in this docs task. |
| Field acceptance | Render live and CI success are distinct from device/user acceptance. Live health HTTP, sessions, PWA install on phone, Telegram provider state and store intake not retested here; do not infer pass/fail. |
| Meta Messenger | Research direction only, no approved runtime implementation established. |

## Next work
Continue the user's named module, not a blanket readiness audit. If #243 is requested, inspect fresh PR/CI/Stage evidence and owner review; otherwise leave it isolated. Prioritize actual merchant feedback, including روح وريحان when relevant; Afanan is nonessential test. Production release/intake decisions require appropriate explicit scope; do not reopen closed tasks or assume old operational restrictions apply globally. Append a dated evidence entry when an affected status changes.

Source: GitHub branch/PR metadata and exact-main workflow jobs; Render deployment listings. Not a new release or operational authorization.
