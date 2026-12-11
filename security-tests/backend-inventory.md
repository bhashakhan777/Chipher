# CHiPER application security inventory

Assessment date: 2026-12-11

## Scope and architecture

The checked-in project is a React 19 + Vite single-page frontend written in JavaScript. It is deployed as a frontend on Vercel and uses the Supabase JavaScript SDK for hosted authentication. No backend server, route/controller files, OpenAPI document, GraphQL schema, ORM, upload endpoint, or server middleware was found in the repository. The Supabase project, database schema, Row Level Security (RLS) policies, storage policies, Vercel project settings, and production response headers are outside this source-only review.

## Authentication and authorization

The UI uses Supabase password sign-in, sign-up, OTP verification/resend, session restoration, auth-state subscription, and sign-out. The Supabase client is initialized from `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `src/lib/supabase.js`; these are browser configuration values and must not be treated as server secrets. No application role checks or custom authorization policies are present in the frontend. UI route/state gating cannot enforce access to backend data; authorization must be enforced by Supabase policies and any server-side functions.

## API inventory

No custom HTTP API endpoints are defined in this repository. The following hosted authentication operations are invoked through the Supabase SDK; their network paths are controlled by Supabase and were not derived or tested against a live project here.

| Operation | Method | Authentication | Roles | Source |
|---|---|---|---|---|
| Password sign-in | Supabase Auth SDK | Credentials | None defined in app | `src/pages/Login.jsx:36` |
| User sign-up | Supabase Auth SDK | Public registration | None defined in app | `src/pages/Login.jsx:66` |
| Verify sign-up OTP | Supabase Auth SDK | Signup email/code | None defined in app | `src/pages/Login.jsx:99` |
| Resend signup OTP | Supabase Auth SDK | Signup email | None defined in app | `src/pages/Login.jsx:123` |
| Restore current session | Supabase Auth SDK | Existing browser session | None defined in app | `src/App.jsx` |
| Subscribe to auth state | Supabase Auth SDK | Existing browser session | None defined in app | `src/App.jsx:70` |
| Sign out | Supabase Auth SDK | Existing browser session | None defined in app | `src/App.jsx:101` |

## Static findings

| Finding | Severity | Evidence and impact |
|---|---|---|
| Private key is stored in `localStorage` | High | `src/crypto/keyManager.js:258` stores the exported private key as a string. Any successful same-origin script injection or malicious browser extension can read it, and it persists across browser sessions. Prefer a non-exportable Web Crypto key in IndexedDB where feasible, or require encryption at rest with a user-held secret and document recovery tradeoffs. |
| Authorization boundary is not verifiable from this repository | High, conditional | Frontend `isLoggedIn` state is client-controlled and is not a backend security boundary. No data tables or RLS policies are included. Verify that every Supabase table/function/storage bucket enforces ownership and role policies; otherwise cross-user access may be possible. |
| Image upload checks trust the browser MIME label and have no visible size/dimension cap | Medium | `src/App.jsx:351` and `:608` check only `file.type.startsWith("image/")`. Files are processed locally today, but malformed or very large image dimensions can cause memory or CPU exhaustion. Validate supported formats by decoding, cap file size and pixel dimensions, and handle decode failures. |
| Deployment security headers were not verifiable | Informational | No Vercel configuration was assessed for CSP, frame protections, MIME sniffing protection, referrer policy, or permissions policy. Review response headers on the deployed origin. |

No custom SQL, command, template, LDAP, or server-side path handling was found in the checked-in application source. No hardcoded Supabase credential values were inspected or reproduced in this report. Dependency state was separately checked with `npm audit` and reported zero vulnerabilities.

## Dynamic assessment status

No live DAST was performed. The assessment environment did not have `CHIPER_BASE_URL` or test account variables configured. The CI workflow added in this change is manual-dispatch only; it runs Selenium against the supplied authorized staging URL and performs a bounded GET-only 100-user, 60-second baseline. It does not attempt destructive authentication, data modification, IDOR, or injection probes.

## Limitations and next evidence needed

To complete the backend and hosted-service assessment, review the Supabase schema and RLS/storage policies, Supabase Auth settings, Vercel deployment headers/configuration, and an explicitly authorized staging URL with dedicated test credentials. No production credentials or environment values are required in this report.
