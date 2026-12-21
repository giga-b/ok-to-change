# Shared contract

Read this first. It fixes names and shapes so lanes can build at the same time. If something here is wrong or impossible, stop and say so in your report. Do not change it yourself.

## Product in one paragraph

A Jira app (Forge, UI Kit, JavaScript). A person proposes a change to a watched detail on a ticket. Inside the rules it saves at once. Outside them the ticket keeps the old value until each named team confirms and every blocking ticket is done. One decline, with a reason, stops it. The design is approved and final: `../okay-to-change-final.html` (source `../loop/mkt/v3.js`). Copy its words, order and states.

## Files and owners

| Path | Owner |
|---|---|
| `manifest.yml`, `package.json`, `src/index.js`, `scripts/` | Lead |
| `src/engine/engine.js` | Done. Import it, do not copy its logic |
| `src/server/{store,jira,changes,setup,watch,tag,sample,done,resolver}.js` | Lane 1 |
| `src/ui/ticket.jsx` (entry), `src/ui/ticket/**`, `src/ui/shared/**` | Lane 2 |
| `src/ui/page.jsx` (entry), `src/ui/page/**` | Lane 3 |
| `src/server/{links,rovo}.js`, `src/rovo/**` | Lane 4 |
| `locales/parts/en/<ticket|page|server|rovo|shared>.json` | The lane that uses it |

Tests sit beside the code as `*.test.js` and run with `node --test`. Only the Lead runs `forge`, installs packages or touches a Jira site. No lane uses MCP tools.

## Rules for everyone

- JavaScript ES modules. No TypeScript, no new packages. Available: `@forge/api`, `@forge/react`, `@forge/bridge`, `@forge/resolver`, `@forge/kvs`, `react`.
- Check every Forge or Jira call against the docs before using it. Saved copies are in `../loop/docs/*.txt`. Fetch others with `node g.js /platform/forge/...` from that folder (prefix `MSYS_NO_PATHCONV=1` in Git Bash). Never guess an API, prop or scope.
- No visible text in code. Use keys, with plain English in your `locales/parts/en/*.json` as nested objects, for example `{"ticket":{"preview":{"title":"..."}}}`. Values use `{name}` placeholders and `t(key, {name})` from `src/ui/shared/text.js`.
- Short sentences, plain words, no em dashes.
- Keep files small and names clear. Comments only where the reason is not obvious.

## Data

```js
Field   = { id, name, icon, color?, source: 'ours' | 'jira' }        // id is a real Jira field id, e.g. customfield_10042 or duedate
Team    = { id, name, groupId | null, icon, color, sampleName? } // id is our own stable id. groupId null only for samples
Rule    = { id, field: Field.id, op: 'changes'|'above'|'below'|'is', value, needs: [Team.id | 'blockers'] }
Config  = { version, fields, teams, rules, message, buttons: { yes, no } }   // one per project
Person  = { accountId | null, name }                          // sample people have a name and no accountId
Reason  = { field, op, value }                                // from engine.check
```

Icons: `food chair music test help horn shield truck cash user home bell clock cal server eye tag link plus pin people flag star mail phone doc case globe idea chart`. Colors: `blue teal green lime yellow orange red magenta purple gray`.

Values are always strings in the app. `setField` in `jira.js` turns them into what Jira expects.

## Server calls

UI calls `call(name, payload)` from `src/ui/shared/call.js`, which wraps `invoke` from `@forge/bridge`. Every resolver returns `{ ok: true, data }` or `{ ok: false, error: { code, params? } }`. The UI turns the code into words. The server decides who the person is from `req.context.accountId`. It never trusts a name, team or ticket sent by the screen without checking.

`as` is a Team.id, or `''` for the asker. The server uses it only on sample tickets and ignores it everywhere else. From the ticket panel the issue comes from `req.context.extension.issue`. From the page the payload has `issueId`, and the server first reads that ticket as the user.

| Call | Payload | data |
|---|---|---|
| `getTicket` | `{ issueId?, as? }` | TicketView |
| `preview` | `{ next: {fieldId: value} }` | `{ needs: {id: Reason[]}, notNeeded: Team.id[], changes: [{field, from, to}], mail: {subject, body} }` |
| `propose` | `{ next, reason, as? }` | TicketView |
| `answer` | `{ issueId?, teamId, yes, reason?, as? }` | TicketView |
| `cancel` | `{ as? }` | TicketView |
| `putBack` | `{ ask: boolean }` | TicketView |
| `dismiss` | `{}` | TicketView |
| `sampleFinishBlocker`, `sampleChangeOutside` | `{}` | TicketView. Sample tickets only |
| `getLinks` | `{ fields: [Field.id] }` | `{ items: LinkItem[] }` |
| `getOverview` | `{ as? }` | `{ rows: OverviewRow[], hasSamples, people }` |
| `getRules` | `{}` | `{ config, canEdit, busyTeams: {teamId: issueKey} }` |
| `saveRules` | `{ config }` | `{ config }`. Error `conflict` when `version` is old |
| `findGroups` | `{ query }` | `[{ groupId, name }]` |
| `listFields` | `{}` | `[{ id, name, source }]` fields that can be watched |
| `addField` | `{ name }` | `{ field }`. Makes or reuses one of our protected fields. Project admin only |
| `getHistory` | `{}` | `{ rows: HistoryRow[] }` newest first, up to 200 |
| `addSamples`, `removeSamples` | `{ template: 'event' | 'release' }`, `{}` | `{ added }`, `{ removed }` |
| `getTips`, `setTips` | `{}`, `{ hidden: [screen] }` | `{ hidden }`. Per person |

```js
TicketView = {
  issue: { id, key, summary, projectKey, url }, sample, people: [{ as, name, label }],   // people only on samples
  asker: Person, me: { teams: [Team.id], canAnswer: [Team.id], isAsker },
  config: { fields, teams, rules, buttons }, values: { fieldId: string },
  blockers: [{ key, summary, url, done }],
  waiting: null | { id, by: Person, at, reason, changes: [{field, from, to}], needs: {id: Reason[]}, answers: {teamId: Person}, left: [id] },
  declined: null | { team, person: Person, reason, changes },
  outside: null | { person: Person, at, changes },
  saved: null | { kind: 'now' | 'confirmed', changes },       // only in the reply that saved it
}
OverviewRow = { issue, by: Person, at, state: 'waiting'|'declined', changes, left: [{ id, label }], canAnswer: [Team.id], teams }
HistoryRow  = { id, at, issue: {key, url}, change: {field: name, from, to}, status: 'saved'|'changed'|'waiting'|'declined'|'cancelled'|'outside'|'putback', by: Person, answered: [Person], note, steps: [{ at, code, person: Person, note }] }
LinkItem    = { kind: 'page'|'issue', title, url, heading | null, quote | null, auto: boolean, field: Field.id }
```

Error codes: `same empty number not-needed already own-change not-member reason stale busy conflict not-admin no-permission not-found not-sample jira-failed`.

## Server behaviour

- Each answer is its own storage key, written with `keyPolicy: 'FAIL_IF_EXISTS'`, so two people answering at once both count. Saving to Jira is guarded the same way, so it happens once.
- Right before saving: read the values, rules and blockers again, then use `settle` from the engine. `stale` stops the change and tells the asker.
- Our own fields are saved with `PUT /rest/api/3/app/field/{fieldIdOrKey}/value` as the app. Jira's own fields use the normal edit call as the app.
- A blocking ticket is one linked with "is blocked by" whose status category is not done. When any ticket becomes done, recheck the changes waiting on it.
- An empty Jira group never lets a change through.
- Editing rules needs project admin. Check with Jira's permission API as the user.
- Never show a ticket, page or person the user cannot see in Jira.

## Shared UI (Lane 2 builds, Lane 3 imports from `src/ui/shared/ui.jsx`)

`<TeamTile team size? />`, `<PersonChip person />`, `<StatusTag kind text />` (kind: wait, done, bad, info, idle), `<ActionButton kind onPress isDisabled? isLoading?>` (kind: primary, yes, no, add, plain, quiet), `<TitleRow icon? title right? sub? />` (the gray first row), `<Panel tone>` (tone: plain, wait, good, bad), `<ChangeLine from to field />`, `<Tip screen steps next onNext />`, `<ErrorNote code params />`. Also `text.js` (`t`), `call.js` (`call`), `tips.js` (`useTips()`).

Colors must be Atlassian design tokens, so dark mode works.
