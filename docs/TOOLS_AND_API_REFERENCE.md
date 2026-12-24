# Tools and API reference

All six tools are read-only. All sample data here is invented.

- [Access](#access)
- [Common behaviour](#common-behaviour)
- Tools: [get_identity_cube](#get_identity_cube) · [search_entitlements](#search_entitlements) · [list_roles](#list_roles) · [get_task_results](#get_task_results) · [diagnose_provisioning_failures](#diagnose_provisioning_failures) · [inspect_task_error](#inspect_task_error)
- [Plugin REST API](#plugin-rest-api)

## Access

Every call needs an access token for the gateway. The rules are in `policies/policies.json`:

| Scope | Allows |
|---|---|
| `iiq:read` | `get_identity_cube`, `search_entitlements`, `list_roles`, `get_task_results` |
| `iiq:diagnostics` | `diagnose_provisioning_failures`, `inspect_task_error` |
| `iiq:privileged-audit` | Seeing privileged identities, together with one of the scopes above |

| HTTP status | Meaning |
|---|---|
| `200` | The call was allowed. A tool error or invalid arguments also arrive as `200`, inside the MCP message |
| `400` | Not a single JSON-RPC message |
| `401` | No valid token. `WWW-Authenticate` says where to log in |
| `403` | Denied by policy. `WWW-Authenticate` names the missing scope, if there is one |
| `503` | A security step failed, so the call didn't run |

`GET /.well-known/oauth-protected-resource/mcp` returns the login information without a token.

## Common behaviour

**Results** arrive as JSON text in the MCP response. A field is `null` when IIQ has no value for it.

**Paging** applies to `search_entitlements`, `list_roles` and `get_task_results`:

| Input | Type | Default | Description |
|---|---|---|---|
| `limit` | integer, 1–50 | `10` | Results per page |
| `startIndex` | integer, from 1 | `1` | Position of the first result |

When there are more results, the answer includes `nextStartIndex`.

**Text inputs** are 1–200 characters without control characters.

**Errors** set `isError` and return a code with a safe message:

```json
{ "error": { "code": "REFUSED", "message": "IdentityIQ refused the request: the service account login failed or it lacks the needed right." } }
```

| Code | Meaning |
|---|---|
| `UNREACHABLE` | The broker, IIQ or IIQ's token endpoint didn't answer correctly |
| `TIMEOUT` | IIQ took longer than `IIQ_TIMEOUT_MS` |
| `REFUSED` | Login failed, or the service account lacks a right |
| `BAD_REQUEST` | IIQ rejected the search |
| `UNEXPECTED` | IIQ sent something unexpected, or the plugin isn't installed |
| `INTERNAL` | A fault in the gateway. See its log |

Input that breaks a rule is rejected before IIQ is contacted.

## get_identity_cube

Looks up one identity. **Source:** SCIM `GET /scim/v2/Users`

| Input | Type | Required | Description |
|---|---|---|---|
| `userName` | string | One of the two | Exact identity name. In some systems this is a full name |
| `id` | string | One of the two | Internal IIQ ID |

**Ask:** *"Who is Alex Kim's manager, and what access does Alex have?"*

```json
{
  "found": true,
  "identity": {
    "id": "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
    "userName": "Alex Kim",
    "displayName": "Alex Kim",
    "active": true,
    "email": "alex.kim@example.com",
    "manager": { "id": "1b2c3d4e5f60718293a4b5c6d7e8f90a", "displayName": "Dana Reyes" },
    "department": "Finance",
    "riskScore": 120,
    "lastRefresh": "2026-01-15T02:10:00.000Z",
    "capabilities": [],
    "roles": [],
    "entitlements": [
      { "application": "Ledger", "account": "akim", "attribute": "groups", "value": "ledger_readers" }
    ],
    "entitlementsTotal": 1
  }
}
```

An unknown identity returns `{ "found": false }`. At most 50 entitlements are listed; `entitlementsTotal` gives the full count.

## search_entitlements

Searches the entitlement catalog. **Source:** SCIM `GET /scim/v2/Entitlements`

| Input | Type | Required | Description |
|---|---|---|---|
| `nameContains` | string | No | Text in the display name |
| `application` | string | No | Exact application name |
| `attribute` | string | No | Exact account attribute, such as `memberOf` |
| `requestable` | boolean | No | Whether users can request it |
| `limit`, `startIndex` | integer | No | [Paging](#common-behaviour) |

**Ask:** *"Which Ledger entitlements can people request?"*

```json
{
  "total": 1,
  "startIndex": 1,
  "returned": 1,
  "items": [
    {
      "id": "2c3d4e5f60718293a4b5c6d7e8f90a1b",
      "displayableName": "ledger_readers",
      "value": "ledger_readers",
      "attribute": "groups",
      "type": "group",
      "application": "Ledger",
      "owner": null,
      "requestable": true
    }
  ]
}
```

## list_roles

Lists business, IT and custom roles. **Source:** SCIM `GET /scim/v2/Roles`

| Input | Type | Required | Description |
|---|---|---|---|
| `nameContains` | string | No | Text in the display name |
| `type` | string | No | Exact role type, such as `business` or `it` |
| `active` | boolean | No | Enabled or disabled roles only |
| `limit`, `startIndex` | integer | No | [Paging](#common-behaviour) |

**Ask:** *"List the active business roles and who owns them."*

```json
{
  "total": 1,
  "startIndex": 1,
  "returned": 1,
  "items": [
    {
      "id": "3d4e5f60718293a4b5c6d7e8f90a1b2c",
      "name": "Finance Analyst",
      "displayableName": "Finance Analyst",
      "type": "business",
      "active": true,
      "owner": "Dana Reyes",
      "inheritance": [],
      "requirements": ["Ledger Reader"],
      "permits": []
    }
  ]
}
```

## get_task_results

Lists recent aggregations, refreshes and other tasks, most recently completed first. **Source:** SCIM `GET /scim/v2/TaskResults`

| Input | Type | Required | Description |
|---|---|---|---|
| `nameContains` | string | No | Text in the task result name |
| `status` | `Success`, `Warning`, `Error`, `Terminated` or `TempError` | No | Completion status |
| `since` | ISO 8601 time with offset | No | Only tasks completed after this time |
| `limit`, `startIndex` | integer | No | [Paging](#common-behaviour) |

**Ask:** *"Did any aggregations fail this week?"*

```json
{
  "total": 1,
  "startIndex": 1,
  "returned": 1,
  "items": [
    {
      "id": "4e5f60718293a4b5c6d7e8f90a1b2c3d",
      "name": "Ledger Account Aggregation",
      "type": "AccountAggregation",
      "completionStatus": "Error",
      "launched": "2026-01-15T02:00:00.000Z",
      "completed": "2026-01-15T02:00:09.000Z",
      "launcher": "Scheduler",
      "messages": ["Unable to connect to the Ledger database"],
      "messagesTotal": 1
    }
  ]
}
```

- A `completionStatus` of `null` means the task hasn't finished.
- `status` is matched over the newest 200 results. If older ones exist, the answer includes a `note`.

## diagnose_provisioning_failures

Lists provisioning transactions, newest first, and counts them by cause. **Source:** plugin [`GET /provisioning-transactions`](#get-provisioning-transactions)

| Input | Type | Required | Description |
|---|---|---|---|
| `status` | `Failed`, `Retry`, `Pending` or `Committed` | No, default `Failed` | See the [status table](#get-provisioning-transactions) |
| `identityName` | string | No | Exact identity name |
| `application` | string | No | Exact application name |
| `since` | ISO 8601 time with offset | No | Only transactions created after this time |
| `limit` | integer, 1–50 | No, default `10` | Most transactions to return |

**Ask:** *"Why is provisioning to Ledger failing?"*

```json
{
  "total": 1,
  "returned": 1,
  "causes": [
    { "application": "Ledger", "error": "400 : Bad Request", "count": 1 }
  ],
  "items": [
    {
      "id": "5f60718293a4b5c6d7e8f90a1b2c3d4e",
      "created": "2026-01-15T09:30:00Z",
      "status": "Failed",
      "type": "Auto",
      "operation": "Create",
      "source": null,
      "application": "Ledger",
      "integration": "Ledger",
      "identityName": "Alex Kim",
      "account": null,
      "retry": { "scheduled": false, "count": 0, "timedOut": false },
      "changes": [
        { "name": "email", "op": "Set" },
        { "name": "password", "op": "Set" }
      ],
      "errors": ["400 : Bad Request"]
    }
  ]
}
```

- `changes` never includes values.
- `causes` covers only the returned items. For a wider view, raise `limit`.
- There is no `startIndex`. To see older transactions, narrow by identity, application or time.
- IIQ records only failures by default, so `Committed` may return nothing. The answer includes a note about this.

## inspect_task_error

Explains why one task failed. **Source:** plugin [`GET /task-errors/{taskResultId}`](#get-task-errorstaskresultid)

| Input | Type | Required | Description |
|---|---|---|---|
| `taskResultId` | string, up to 64 letters and digits | Yes | The `id` from `get_task_results` |

**Ask:** *"Why did the last Ledger aggregation fail?"* The assistant normally calls `get_task_results` first to find the ID.

```json
{
  "found": true,
  "task": {
    "id": "4e5f60718293a4b5c6d7e8f90a1b2c3d",
    "name": "Ledger Account Aggregation",
    "status": "Error",
    "errors": ["Unable to connect to the Ledger database"],
    "warnings": [],
    "definition": "Ledger Account Aggregation",
    "launched": "2026-01-15T02:00:00Z",
    "completed": "2026-01-15T02:00:09Z",
    "launcher": "Scheduler",
    "host": "iiq-host-1",
    "stackTrace": null,
    "partitionProblems": []
  }
}
```

An unknown ID returns `{ "found": false }`. `stackTrace` is `null` when IIQ didn't store one, which is common; the full trace is then only in IIQ's own log.

## Plugin REST API

**Base path:** `/identityiq/plugin/rest/agent-diagnostics`
**Login:** Basic auth or an IIQ browser session
**Right:** `AgentDiagnosticsRead`

`curl` asks for the password when you give only a user name, which keeps it out of your shell history.

### GET /provisioning-transactions

| Parameter | Default | Description |
|---|---|---|
| `status` | all | See below. Upper or lower case |
| `identityName` | none | Exact identity name |
| `application` | none | Exact application name |
| `since` | none | ISO 8601 time with offset |
| `limit` | `10` | 1–50 |

| `status` | Finds |
|---|---|
| `Failed` | Failed transactions |
| `Pending` | Transactions still waiting |
| `Retry` | Pending transactions with a retry scheduled. IIQ 8.0 has no separate status for this |
| `Committed` or `Success` | Successful transactions, if IIQ is set to record them |

```bash
curl -u svc_mcp_diag 'http://localhost:8080/identityiq/plugin/rest/agent-diagnostics/provisioning-transactions?status=Failed&limit=5'
```

The answer has `total`, `returned`, `incomplete` and `items`. Items look like those in [the tool's sample](#diagnose_provisioning_failures). `incomplete` is `true` when a `Retry` search left older pending transactions unchecked.

### GET /task-errors/{taskResultId}

```bash
curl -u svc_mcp_diag 'http://localhost:8080/identityiq/plugin/rest/agent-diagnostics/task-errors/4e5f60718293a4b5c6d7e8f90a1b2c3d'
```

The answer is the `task` object from [the tool's sample](#inspect_task_error).

### Status codes

| Code | Meaning | Body |
|---|---|---|
| `200` | Success | JSON |
| `400` | Invalid parameter | `{"error":"limit must be a number from 1 to 50"}` |
| `401` | No login, or a wrong password | Varies |
| `403` | The account lacks `AgentDiagnosticsRead` | Varies |
| `404` with JSON | No such task result | `{"error":"Task result not found"}` |
| `404` with HTML | The plugin isn't installed or enabled | IIQ's error page |
| `405` | Not a GET request | Tomcat's error page |
