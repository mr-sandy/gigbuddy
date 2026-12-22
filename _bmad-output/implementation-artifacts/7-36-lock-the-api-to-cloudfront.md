# Story 7.36: Lock the API to CloudFront

Status: ready-for-dev

<!-- Source: conversation with Sandy, 2026-12-21 (epics.md "Decisions, 2026-12-21");
     deferred-work.md "Function URL lock not enforced" (Story 1.3 review, 2026-06). -->

## Story

As Sandy,
I want the API Lambda to answer only requests that come through gig.cormie.com,
so that nobody can call its raw AWS address directly and run up Lambda charges.

## Acceptance Criteria

1. The Function URL uses `AWS_IAM` auth. CloudFront signs requests to it with an Origin Access
   Control (OAC). The resource policy allows only `cloudfront.amazonaws.com` with
   `AWS:SourceArn` = the GigBuddy distribution. No statement allows principal `*`.
2. A direct unsigned request to the Function URL hostname gets 403 from AWS and **does not
   invoke the Lambda**.
3. Through gig.cormie.com everything works as before: login, `/api/v1/me`, reads, song and gig
   saves (PUT), deletes, logout, `/api/v1/health`, error reporting.
4. Every browser request to `/api/*` with a body sends `x-amz-content-sha256` = the lowercase
   hex SHA-256 of the exact body string sent. This covers both `apiFetch` and the login call in
   `auth-api.ts`.
5. The old `HttpOrigin` + `FurlInvokeFromCloudFront` permission and the comment claiming
   direct hits return 403 are gone. `deferred-work.md` marks the item resolved.
6. `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
7. Deployed at a time Sandy agrees (not a gig day); smoke tests green; the checks in Task 6
   pass.

## Tasks / Subtasks

- [ ] **Task 1: Spike the synth first** (AC: 1). Before the client work, get infra synthesising
      and `cdk diff` clean, since the risks are here:
  - [ ] `api-stack.ts`: `addFunctionUrl({ authType: FunctionUrlAuthType.AWS_IAM })`; expose
        the `FunctionUrl` as a public field (`functionUrl`).
  - [ ] `web-stack.ts`: `/api/*` origin →
        `FunctionUrlOrigin.withOriginAccessControl(props.functionUrl)` from
        `aws-cdk-lib/aws-cloudfront-origins` (present in the installed aws-cdk-lib 2.258).
        Keep `CACHING_DISABLED`, `ALL_VIEWER_EXCEPT_HOST_HEADER`, `ALLOW_ALL`, HTTPS redirect.
        Delete `CfnPermission FurlInvokeFromCloudFront` and its comment. Drop the
        `lambdaFunctionArn` / `lambdaFunctionUrlDomain` props if nothing else uses them.
  - [ ] Check, and record in Completion Notes:
        - **No dependency cycle.** The OAC helper adds a Lambda permission whose
          `SourceArn` is the distribution. It must land in `GigbuddyWeb` (same pattern as
          today's `CfnPermission`), not in `GigbuddyApi`. If synth reports a cycle, create
          the permission explicitly in `WebStack` instead.
        - **Permissions.** Read what the helper grants in the synthesised template. AWS may
          require both `lambda:InvokeFunctionUrl` and `lambda:InvokeFunction` for
          CloudFront → Function URL. Check the current AWS docs; add the second if needed.
        - **Export removal.** `GigbuddyApi` deploys before `GigbuddyWeb`. If `cdk diff`
          shows Api *removing* an export that the deployed Web still imports
          (`LambdaFunctionUrlDomain`/function ARN), keep it one more deploy with
          `this.exportValue(...)` in `ApiStack` and add a deferred-work line to drop it later.
        - **No public permission left.** The `AWS::Lambda::Permission` with
          `Principal: '*'` / `FunctionUrlAuthType: NONE` that `addFunctionUrl` added is gone.
- [ ] **Task 2: Body hash header** (AC: 4)
  - [ ] New `web/src/api/content-hash.ts`: `sha256Hex(body: string): Promise<string>` via
        `crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))` → lowercase hex.
  - [ ] `client.ts`: when there is a body, serialise once, then set both `content-type` and
        `x-amz-content-sha256: await sha256Hex(serialised)`; send that same string.
  - [ ] `auth-api.ts` login `POST`: same treatment (or route it through a shared helper; don't
        duplicate the hashing).
  - [ ] Any other `fetch` to `/api/` with a body (`git grep -n "fetch(" web/src`; today only
        `client.ts` and `auth-api.ts`): same.
  - [ ] Tests: `content-hash.test.ts` (known vector: `sha256Hex('')` =
        `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`); `client.test.ts`
        asserts the header matches the hash of the body actually sent and is absent on GET;
        same for login in `auth-api.test.ts`.
- [ ] **Task 3: Infra tests** (AC: 1, 5)
  - [ ] `api-stack.test.ts`: Function URL `AuthType: AWS_IAM`; no `AWS::Lambda::Permission`
        with `Principal: '*'`.
  - [ ] `web-stack.test.ts`: an `AWS::CloudFront::OriginAccessControl` with
        `OriginAccessControlOriginType: lambda`, `SigningBehavior: always`,
        `SigningProtocol: sigv4`; the `/api/*` origin uses it; the Lambda permission has
        `Principal: cloudfront.amazonaws.com` and `SourceArn` = the distribution. Replace the
        old `FurlInvokeFromCloudFront` test.
  - [ ] `infra/bin/gigbuddy.ts` + `gigbuddy.test.ts`: pass `functionUrl` instead of the old
        props.
- [ ] **Task 4: Docs** (AC: 5)
  - [ ] `deferred-work.md`: mark "Function URL lock not enforced" resolved by 7.36 (leave the
        esbuild note in that bullet as still open, if it is).
  - [ ] `architecture.md`: where it describes the API origin / Function URL auth, say
        `AWS_IAM` + CloudFront OAC, and that browsers send `x-amz-content-sha256` on bodies.
- [ ] **Task 5: Verify locally** (AC: 6): lint, typecheck, test, build; `cdk diff` reviewed
      against Task 1's checklist.
- [ ] **Task 6: Ship** (AC: 7). **Agree a time with Sandy first.**
  1. Commit `Implement story 7.36: Lock the API to CloudFront`; push; watch the run.
     Between the Api deploy (URL flips to IAM) and the Web deploy (CloudFront starts
     signing) the API returns 403 for a few minutes. CloudFront's 403 → `/index.html`
     error response turns that into a 200 HTML page. `apiFetch` fails to parse it and the
     outbox retries. No edit is lost, but the app can't load fresh data until Web finishes.
  2. Checks after the run is green:
     - `curl -s -o /dev/null -w '%{http_code}' https://<function-url-host>/api/v1/health`
       → `403`, and the Lambda `Invocations` metric doesn't move for it.
     - `curl https://gig.cormie.com/api/v1/health` → 200 `{"status":"ok"}` (the pipeline
       smoke test covers this too).
     - Sandy signs in on the laptop, edits one song field, saves, reloads and sees it, then
       changes it back. That's the only manual check; it proves the PUT signing.
  3. If PUTs fail after deploy (body hash rejected): the outbox keeps the edits. Revert the
     commit and push; edits flush once the old origin is back.

## Dev Notes

### What exists today

- `api-stack.ts:80`: `addFunctionUrl({ authType: NONE })`. CDK adds a public
  `lambda:InvokeFunctionUrl` permission (principal `*`), so the URL is open to anyone.
- `web-stack.ts`: `/api/*` → `HttpOrigin(functionUrlDomain)` with
  `ALL_VIEWER_EXCEPT_HOST_HEADER`; plus `CfnPermission FurlInvokeFromCloudFront` (principal
  `*`, `SourceArn` = distribution). For unsigned NONE-auth calls that condition can never
  match, so it adds nothing. The comment says direct hits return 403; they return 200/401.
- The deferred-work fix ("use `CfnUrl` and keep only the CloudFront-scoped permission") would
  most likely block CloudFront too, for the same reason. OAC is the supported mechanism.

### Why the body hash

With OAC, CloudFront signs requests to the Lambda origin but does not hash the request body.
For PUT/POST, AWS expects the viewer to send `x-amz-content-sha256`; without it, signed
requests with a body are rejected. GETs and bodiless DELETEs need nothing. Confirm against the
current CloudFront "Restrict access to an AWS Lambda function URL origin" docs during Task 1.

### Authorization header

OAC replaces the `Authorization` header with its SigV4 signature. The API authenticates with
the `gigbuddy_session` cookie; the only API mention of `authorization` is the logger's
redaction list. Nothing breaks, but confirm with `git grep -n -i authorization api/src`.

### Fallback if OAC proves unworkable

CloudFront adds a secret custom origin header and a Hono middleware rejects requests without
it. That's simpler, but the Lambda is still invoked (and billed, briefly) for direct hits.
Don't switch without asking Sandy.

### Review depth

Auth path and every sync write: full three-layer review.

### References

- `deferred-work.md` → "Function URL lock not enforced"
- `epics.md` → "Decisions, 2026-12-21", Story 7.36
- Story 7.35 (lower Lambda cap, 429 handling): ship it first

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List

### Change Log

- 2026-12-21: Story created.
