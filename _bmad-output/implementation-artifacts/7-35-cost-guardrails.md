# Story 7.35: Cost guardrails

Status: ready-for-dev

<!-- Source: conversation with Sandy, 2026-12-21, after 7.34 removed the WAF
     (epics.md "Decisions, 2026-12-21"): cap how much a flood of requests can cost,
     and hear about one within the hour instead of the next day. -->

## Story

As Sandy,
I want a lower cap on the API and hourly traffic alarms,
so that someone hammering gig.cormie.com can't quietly run up a big bill.

## Acceptance Criteria

1. The API Lambda's reserved concurrency is 10 (was 50).
2. A request the Lambda service throttles (HTTP 429) never loses an edit: the outbox keeps the
   entry and retries it with the usual backoff. `apiFetch` returns a 429 without parsing its
   body (as it does for 401). Every other 4xx keeps today's behaviour.
3. Alarm, eu-west-2: API Lambda `Invocations` > 1,000 in one hour → email to `budgetEmail`.
4. Alarm, us-east-1: CloudFront `Requests` for the GigBuddy distribution > 20,000 in one
   hour → email to `budgetEmail`.
5. No Cost Anomaly Detection here: it's account-wide and belongs to the shared platform
   (`~/dev/cormie-platform/docs/brief.md`).
6. Alarms treat missing data as not breaching, and email again when they clear.
7. `architecture.md` cost guardrails describe the new cap and alarms.
8. `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
9. Deployed via the normal pipeline; the run is green. Sandy confirms the two AWS
   subscription emails (one per SNS topic).

## Tasks / Subtasks

- [ ] **Task 1: Lambda cap** (AC: 1)
  - [ ] `infra/lib/stacks/api-stack.ts:42`: `reservedConcurrentExecutions: 10`. Update the
        matching assertion in `api-stack.test.ts` if there is one; add one if not.
- [ ] **Task 2: 429 is retryable** (AC: 2)
  - [ ] `web/src/api/client.ts`: after the 401 early return, add the same early return for
        429 (no `res.json()`, no schema parse; `data` undefined). Comment in the file's style:
        a throttled request's body comes from the Lambda service, not our envelope.
  - [ ] `web/src/sync/flusher.ts`: before the `>= 400 && < 500` drop branch, handle 429 like
        5xx: `markPending(entry.id, attempts + 1)`, `scheduleRetry`, return
        `'retry-scheduled'`. Update the header comment's outcome list.
  - [ ] Tests: `client.test.ts`, where a 429 with a non-JSON body returns `{ status: 429 }`
        without throwing; `flusher.test.ts`, where a 429 leaves the entry pending with
        attempts incremented and a retry scheduled. Existing 4xx-drop test unchanged.
- [ ] **Task 3: Lambda alarm, eu-west-2** (AC: 3, 6)
  - [ ] `ObservabilityStack`: add an SNS topic (`gigbuddy-alarms`) with an email
        subscription to `props.budgetEmail`, and an alarm on `AWS/Lambda` `Invocations`,
        dimension `FunctionName` = the API function's name, `Sum` over 1 hour,
        threshold 1,000, `GREATER_THAN_THRESHOLD`, 1 evaluation period,
        `TreatMissingData.NOT_BREACHING`, alarm and OK actions → the topic.
        Pass the function name in as a prop (`apiFunctionName`), taking it from `ApiStack`
        (export the existing `FUNCTION_NAME` constant or add a `functionName` field; plain
        string, no cross-stack token needed if it's the constant).
  - [ ] `observability-stack.test.ts`: topic + subscription + alarm properties.
- [ ] **Task 4: us-east-1 stack** (AC: 4, 6)
  - [ ] New `infra/lib/stacks/cost-watch-stack.ts` (`GigbuddyCostWatch`, us-east-1,
        `crossRegionReferences: true`), props `distributionId`, `budgetEmail`:
        - SNS topic + email subscription, as in Task 3.
        - Alarm on `AWS/CloudFront` `Requests`, dimensions `DistributionId` and
          `Region: 'Global'`, `Sum` over 1 hour, threshold 20,000, otherwise as Task 3.
          (CloudFront metrics exist only in us-east-1, hence this stack.)
  - [ ] `WebStack`: `distribution` is already a public field; nothing to add.
  - [ ] `infra/bin/gigbuddy.ts` + `gigbuddy.test.ts`: create the stack after `GigbuddyWeb`,
        passing `web.distribution.distributionId` (keep the `WebStack` instance in a
        variable). `crossRegionReferences` on both sides handles the eu-west-2 → us-east-1
        value.
  - [ ] `cost-watch-stack.test.ts`: topic, subscription and alarm properties.
- [ ] **Task 5: Docs** (AC: 7)
  - [ ] `architecture.md` "Cost guardrails": reserved concurrency 50 → 10 (with one line on
        why: observed peak 4); add bullets for the two hourly alarms. Layout tree:
        add `cost-watch-stack.ts  # us-east-1: CloudFront request alarm`.
  - [ ] `infra/runbooks/bootstrap.md` §4 stack list: add `GigbuddyCostWatch` after
        `GigbuddyWeb`, and a note that each SNS topic sends a confirmation email that must be
        clicked.
- [ ] **Task 6: Verify and ship** (AC: 8, 9): `pnpm lint`, `pnpm typecheck`, `pnpm test`,
      `pnpm build`; `cdk diff` shows only: Api concurrency change, Observability additions,
      Web gains a cross-region export writer, new `GigbuddyCostWatch`. Commit
      `Implement story 7.35: Cost guardrails`; push; watch the run (`GH_TOKEN=$(gh auth
      token --user mr-sandy)` if needed). Tell Sandy to click the two "AWS Notification -
      Subscription Confirmation" emails. Check: `aws cloudwatch describe-alarms` in both
      regions shows both alarms `OK` (or `INSUFFICIENT_DATA` briefly).

## Dev Notes

### Numbers behind the thresholds (CloudWatch, 2026-12-07 → 12-21)

- Lambda: peak 87 invocations/hour; peak concurrency **4**. Cap 10 leaves headroom for
  page-load bursts and cold starts. 1,000/hour is ~11× the busiest real hour.
- CloudFront: normal peak 87 requests/hour; one unexplained burst of 4,824 in the hour from
  20:53 UTC on 2026-12-20 (4,753 of them in five minutes, no 4xx, ~6 MB, Lambda quiet, so
  cached static files). No access logs, so its source is unknown. 20,000/hour sits well
  above both; sustained at that rate it's ~14M requests/month, just past CloudFront's free
  10M.
- Worst cases this bounds: at cap 10, a login-guessing flood (argon2id m=64 MiB, t=3 per
  attempt) costs at most ~$170/month in Lambda duration, down from ~$860 at 50.

### Why 429 matters now

The Lambda service answers a throttled Function URL call with 429 and its own JSON body
(`{"Message":"Rate Exceeded."}`). Today that body fails `PutResponseSchema`, `apiFetch` throws,
and the flusher's catch retries, so edits survive only by accident. If the body ever parsed,
the `4xx → drop` branch would silently delete the edit. With the cap at 10 a throttle is
plausible, so make it explicit.

### Account-wide, not GigBuddy-only

The AWS account also hosts other sites (Trains, Jello, www.cormie.com). Account-wide pieces
(Budgets, Cost Anomaly Detection) move to the shared platform repo
(`~/dev/cormie-platform/docs/brief.md`); this story doesn't touch them.

### Left alone on purpose

- Budgets and Cost Anomaly Detection (shared platform).
- The Lambda Function URL being publicly callable: Story 7.36.
- CloudFront access logging (would explain bursts like 2026-12-20, but costs S3 and
  is a separate decision).

### Review depth

Touches sync (the 429 branch), so run the full three-layer review on the
`client.ts`/`flusher.ts` diff; the infra additions are new resources only.

### References

- `epics.md` → "Decisions, 2026-12-21", Story 7.35
- `architecture.md` → Cost guardrails; "API response envelope" and "Error handling" (§ for
  the outbox outcomes)
- `web/src/sync/flusher.ts` outcome list; `web/src/api/client.ts` 401 early return

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log

- 2026-12-21: Story created.
