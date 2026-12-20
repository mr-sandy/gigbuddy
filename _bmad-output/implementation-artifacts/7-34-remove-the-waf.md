# Story 7.34: Remove the WAF

Status: done

<!-- Source: conversation with Sandy, 2026-12-20 (epics.md "Decisions, 2026-12-20"):
     the CloudFront WAF web ACL costs about $6/mo at list price (web ACL $5 + rule $1 +
     $0.60 per million requests), more than the rest of the stack together, and its one
     rate-limit rule is redundant given the auth gate, Lambda reserved concurrency and
     budget alarms. Remove it. -->

## Story

As Sandy,
I want the WAF web ACL gone from GigBuddy's AWS stacks,
so that I'm not paying about $6 a month for a rate limit the app doesn't need.

## Acceptance Criteria

1. `GigbuddyWebCert` (us-east-1) creates only the ACM certificate: no `AWS::WAFv2::WebACL`,
   no `wafArn` property, no `WafArn` output.
2. The `GigbuddyWeb` CloudFront distribution has no web ACL (`webAclId` is gone and
   `WebStackProps` has no `wafArn`). Everything else on the distribution is unchanged:
   certificate, TLS policy, behaviours, error responses, DNS/CAA records, the
   `FurlInvokeFromCloudFront` permission and outputs.
3. `infra/bin/gigbuddy.ts` and `infra/bin/gigbuddy.test.ts` no longer pass `wafArn`.
4. Tests: `web-cert-stack.test.ts` asserts no web ACL is synthesised (replacing the
   rate-limit test); `web-stack.test.ts` asserts the distribution config has no `WebACLId`.
5. Comments and docs no longer describe a WAF in place: `web-stack.ts` comment,
   `web/src/api/client.ts` comment, `infra/runbooks/bootstrap.md`, and `architecture.md`
   (cost justification, guardrails, layout tree, summary line).
6. No change to `web/`, `api/` or `shared/` behaviour; no new package. The Function URL lock
   (deferred-work.md) is **not** fixed here.
7. `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
8. Deployed: `GigbuddyWeb` first (detaching the ACL), then the normal pipeline removes the
   ACL from `GigbuddyWebCert`. The Actions run is green and the WAF console in us-east-1
   shows no GigBuddy web ACL.

## Tasks / Subtasks

- [x] **Task 1: WebCert stack** (AC: 1)
  - [x] `infra/lib/stacks/web-cert-stack.ts`: delete the `CfnWebACL` import and block, the
        `wafArn` field, its assignment and the `WafArn` output. Keep the certificate, the
        `certificateArn` field and the `CertificateArn` output exactly as they are.
- [x] **Task 2: Web stack and app wiring** (AC: 2, 3)
  - [x] `infra/lib/stacks/web-stack.ts`: drop `wafArn` from `WebStackProps` and the
        `webAclId: props.wafArn,` line. Comment above `FurlInvokeFromCloudFront`:
        "bypassing CloudFront + WAF" → "bypassing CloudFront". Leave the rest of that comment
        and the permission alone (see "Left alone on purpose").
  - [x] `infra/bin/gigbuddy.ts:68` and `infra/bin/gigbuddy.test.ts:43`: delete the
        `wafArn: cert.wafArn,` line.
- [x] **Task 3: Tests** (AC: 4)
  - [x] `web-cert-stack.test.ts`: replace the rate-limit test with
        `template.resourceCountIs('AWS::WAFv2::WebACL', 0)`. Drop the now-unused `Match`
        import (Biome will flag it).
  - [x] `web-stack.test.ts`: remove `wafArn` from the `synth()` props (line 15); add a test
        that the `AWS::CloudFront::Distribution`'s `DistributionConfig` has no `WebACLId`
        (`Match.absent()`).
- [x] **Task 4: Comments and docs** (AC: 5)
  - [x] `web/src/api/client.ts:75`: "(CDN/WAF HTML)" → "(CDN HTML)". Comment only.
  - [x] `infra/runbooks/bootstrap.md`: §2 "CloudFront's ACM certificate and the
        CloudFront-scoped WAF web ACL must live in `us-east-1`" → "CloudFront's ACM
        certificate must live in `us-east-1`"; §4 `# us-east-1 cert + WAF` → `# us-east-1 cert`.
  - [x] `architecture.md`:
        - Cost justification bullet "CloudFront WAF rate-limit rule (added)…": replace with
          "**No WAF:** removed 2026-12-20 (Story 7.34). A web ACL with one rate-limit rule
          cost about $6/mo at list price, more than everything else here; the auth gate,
          Lambda reserved concurrency and Budgets alarms already bound the risk."
        - Cost guardrails: delete the "CloudFront WAF rate-limit rule" bullet.
        - Layout tree: `web-stack.ts` comment drops "+ WAF"; delete the
          `constructs/ └── rate-limit-waf.ts` lines (that construct never existed; check the
          tree still reads correctly afterwards).
        - Summary line (~1235): drop "WAF rate-limit," from the guardrails list.
        - The ~$1.55/mo table never included the WAF; leave it.
  - [x] Finish with `git grep -n -i -e waf -e webacl -- ':!_bmad-output' ':!pnpm-lock.yaml'`
        and expect nothing except `web-cert-stack.test.ts`'s zero-count assertion and
        `web-stack.test.ts`'s no-`WebACLId` test.
- [x] **Task 5: Verify** (AC: 6, 7): `pnpm lint`, `pnpm typecheck`, `pnpm test`,
      `pnpm build`. Also `pnpm -F infra exec cdk diff GigbuddyWebCert GigbuddyWeb` (needs
      `CDK_DEFAULT_ACCOUNT` and the admin profile) and check it shows only: WebCert loses the
      WebACL, its `WafArn` output and the cross-region export; Web loses `WebACLId` and the
      matching import. Nothing else.
- [ ] **Task 6: Ship in order** (AC: 8). **Ask Sandy before step 1** (it's a manual
      production deploy from the laptop):
  1. From the working tree with the change, deploy the consumer on its own:
     `pnpm -F infra exec cdk deploy GigbuddyWeb --exclusively` (admin profile,
     `CDK_DEFAULT_ACCOUNT` set). CloudFront takes a few minutes. This detaches the ACL and
     drops the cross-region import.
  2. Commit `Implement story 7.34: Remove the WAF`; push; watch the deploy run
     (`gh run watch`, with `GH_TOKEN=$(gh auth token --user mr-sandy)` if the work account
     gets 403). `GigbuddyWebCert` should go to `UPDATE_COMPLETE` with the ACL deleted.
  3. Confirm: `aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1` lists no
     GigBuddy ACL, and `curl -sI https://gig.cormie.com/` returns 200.
  Sandy's quick look: nothing visible changes in the app, so the green run is the check.

## Dev Notes

### What exists today (Story 1.3, 2026-06)

- `GigbuddyWebCert` (us-east-1, `crossRegionReferences: true`) creates the ACM cert and a
  `CLOUDFRONT`-scoped `CfnWebACL` with one rule: block an IP over 500 requests per 5 minutes
  with a 429. No managed rule groups. (architecture.md says 100/5 min; the code says 500.)
- `GigbuddyWeb` (eu-west-2) reads `cert.wafArn` and sets it as the distribution's
  `webAclId`. `certificateArn` crosses regions the same way and **stays**.
- No alarm, dashboard or other stack reads the WAF's CloudWatch metrics
  (`observability-stack.ts` has Budgets and CloudTrail only).

### Why the deploy order matters (the one real risk)

With `crossRegionReferences`, CDK passes `wafArn` from us-east-1 to eu-west-2 through an SSM
parameter: a writer custom resource in `GigbuddyWebCert` creates it, a reader in
`GigbuddyWeb` imports it and tags it as in use. `cdk deploy --all` deploys `GigbuddyWebCert`
before `GigbuddyWeb` (dependency order), so if the pipeline went first:
- the writer refuses to delete an export that's still tagged as in use by `GigbuddyWeb`, and
- WAF refuses to delete a web ACL that's still associated with the distribution.

Either one fails the deploy and rolls back `GigbuddyWebCert`. Deploying `GigbuddyWeb`
exclusively first removes the association and the import; the pipeline run then deletes the
ACL and the export cleanly and re-deploys `GigbuddyWeb` as a no-op. If step 1 is skipped by
mistake and the run fails, the fix is the same: run step 1, then re-run the workflow. Nothing
is left half-deleted, since the stack rolls back.

### Why removing it is safe

- Every `/api/v1/*` route except login sits behind the Hono auth middleware, so a scanner
  gets a cheap 401.
- Lambda reserved concurrency is 50 (`api-stack.ts:42`), which caps cost and blast radius.
- Budgets alarms at $5 and $20/mo (`observability-stack.ts`) catch a runaway bill.
- Static assets are served from CloudFront/S3 and cost almost nothing per request.
- AWS Shield Standard (network-level DDoS protection) comes free with CloudFront and is
  unaffected.
- The WAF never covered the Function URL hostname anyway (see below).

### Left alone on purpose

- **Function URL lock** (deferred-work.md, Story 1.3 review): `addFunctionUrl` still adds a
  public invoke permission, so direct Function URL hits aren't blocked. Separate fix, not
  this story. The `web-stack.ts` comment's "return 403" claim stays for that story to settle;
  only "+ WAF" goes.
- The certificate, its cross-region reference and the us-east-1 stack itself stay;
  CloudFront needs the cert in us-east-1.
- PRD, epics Story 1.3 and old story files stay as history; the 2026-12-20 decision in
  epics.md and the architecture note record the change.

### Review depth

No app state, navigation or data, but it changes production infra, and a wrong deploy order
fails the pipeline. Lightweight code review of the diff is enough; spend the care on the
`cdk diff` check in Task 5 and the order in Task 6.

### Testing

- `web-cert-stack.test.ts`: cert test unchanged; new zero web-ACL count.
- `web-stack.test.ts`: existing distribution tests plus `WebACLId` absent.
- `infra/bin/gigbuddy.test.ts` still synthesises every stack without `wafArn`.
- The deploy itself is verified by the green run and the `list-web-acls` check.

### References

- `_bmad-output/planning-artifacts/epics.md` → "Decisions, 2026-12-20" and Story 7.34
- `_bmad-output/planning-artifacts/architecture.md` → Cost-justified choices, Cost guardrails
- `_bmad-output/implementation-artifacts/deferred-work.md` → Function URL lock
- `_bmad-output/implementation-artifacts/7-30-remove-the-deploy-blackout.md` (similar
  removal story; same ship-and-watch pattern)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5

### Debug Log References

### Completion Notes List

- Tasks 1–5 done as specced. `git grep -i -e waf -e webacl` outside `_bmad-output` and the lockfile finds only the two new tests.
- `pnpm lint` (one pre-existing `!important` warning from 7.33), `typecheck`, `test` (shared 33, infra 33, api 133, web 456) and `build` pass.
- `cdk diff`: only the expected changes (WebCert: WebACL destroy, WafArn output and export removed; Web: `WebACLId` removed, reader import removed). Data and Api unchanged.
- Task 6 step 1 (with Sandy's go-ahead): `cdk deploy GigbuddyWeb --exclusively` succeeded in 80s. Distribution E33KN0OLP4SBKG `WebACLId` now empty; site 200, `/api/v1/songs` 401 signed out.
- Code review (lightweight, inline): diff limited to the spec; no findings.

### File List

- infra/lib/stacks/web-cert-stack.ts, web-cert-stack.test.ts (modified)
- infra/lib/stacks/web-stack.ts, web-stack.test.ts (modified)
- infra/bin/gigbuddy.ts, gigbuddy.test.ts (modified)
- infra/runbooks/bootstrap.md (modified)
- web/src/api/client.ts (modified; comment only)
- _bmad-output/planning-artifacts/architecture.md, epics.md (modified)
- _bmad-output/implementation-artifacts/7-34-remove-the-waf.md (new)
- _bmad-output/implementation-artifacts/sprint-status.yaml (modified)

### Change Log

- 2026-12-20: Story created.
- 2026-12-20: Removed the WAF web ACL (stacks, tests, docs). GigbuddyWeb deployed exclusively to detach it.
- 2026-12-20: Deployed 230eeb4; Actions run 50569519313 green, GigbuddyWebCert UPDATE_COMPLETE, no web ACLs left in us-east-1, site 200. Status → done.
