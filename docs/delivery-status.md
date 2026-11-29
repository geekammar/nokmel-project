# Delivery

| Phase | Status |
| --- | --- |
| P00 | Merged on main through PR #1. |
| P01 | Implemented on feat/p01-identity-invite-onboarding; owner review, CI and manual acceptance required. |
| P02–P09 | Planned. Use the phase prompts after P01 review and merge. |

P00 base revision: a7eecbce5068dd707d6ac78b8f0fb3574114fe7d.
P01 base revision: 8247d41ae8b6502487af7349207e053d9006fbc1.

P01 adds migration `drizzle/0000_special_puma.sql`, the `db:migrate` and `admin:bootstrap` commands, and the identity/invitation contract described in the architecture document. Migration application is local and CI-disposable only; no remote database was migrated.

Record the exact reviewed commit, checks, migration notes and acceptance evidence in each phase's PR. Keep real device acceptance independent of routine CI.
