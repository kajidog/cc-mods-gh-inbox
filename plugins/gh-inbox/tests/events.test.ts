import { describe, expect, test } from "claude-code/testing"

import { LATE_MS, lateBy, MERGED_ID, mergeSeen, newEvents, plain, pullIds, SEEN_LIMIT, snippet } from "../hooks/events"
import { type Pull, parsePull, parsePullUrl, pullArgv } from "../hooks/github"

const ref = { host: "github.com", owner: "o", repo: "r", number: 7 }

function pullWith(changes: Partial<Pull>): Pull {
  return {
    ref,
    viewer: "me",
    author: "someone",
    title: "Add things",
    url: "https://github.com/o/r/pull/7",
    state: "OPEN",
    mergedBy: null,
    closedBy: null,
    closedAt: null,
    comments: [],
    reviews: [],
    commits: [],
    head: "",
    checks: [],
    checksTotal: 0,
    ciState: null,
    mergeable: "UNKNOWN",
    mergeState: null,
    isDraft: false,
    autoMerge: null,
    reviewDecision: null,
    verdicts: [],
    requested: [],
    ...changes,
  }
}

/** A check run of GitHub Actions, as the newest commit's checks list it, `at` when it ended. */
const run = (id: string, name: string, failedStep: string | null, at = "") => ({
  id,
  name,
  isFailed: failedStep !== null,
  failedStep,
  url: "",
  isPending: false,
  conclusion: failedStep === null ? "SUCCESS" : "FAILURE",
  actions: null,
  summary: "",
  annotations: [],
  annotationCount: 0,
  at,
})

const options = { nicknames: { "long-reviewer-name": "レビ" }, notifySelf: false, language: "ja" } as const
const texts = (pull: Pull, seen: string[] = []) => newEvents(pull, new Set(seen), options).map(event => event.text)

describe("newEvents", () => {
  test("the first look at a pull request notifies nothing", async () => {
    const pull = pullWith({ comments: [{ id: "c1", author: "a", body: "hi", at: "2026-01-01T00:00:00Z", url: "" }] })
    expect(newEvents(pull, undefined, options)).toEqual([])
    expect(pullIds(pull)).toEqual(["c1"])
  })

  test("a new comment names its author by nickname", async () => {
    const pull = pullWith({
      comments: [
        { id: "c1", author: "long-reviewer-name", body: "<!-- x -->\n## **Looks** good\nmore", at: "2026-01-01T00:00:00Z", url: "" },
      ],
    })
    expect(texts(pull)).toEqual(["レビさんがコメントしました。Looks good"])
  })

  test("a notice keeps its head apart from what a person wrote", async () => {
    const pull = pullWith({
      comments: [{ id: "c1", author: "long-reviewer-name", body: "了解。直します", at: "2026-01-01T00:00:00Z", url: "" }],
      commits: [{ oid: "1", author: "a", title: "fix。b", additions: 1, deletions: 0, at: "2026-01-01T00:00:01Z", url: "" }],
    })
    expect(newEvents(pull, new Set(), options).map(event => [event.who, event.head])).toEqual([
      ["レビさん", "レビさんがコメントしました"],
      ["aさん", "aさんがコミットしました"],
    ])
  })

  test("my own activity is left out unless asked for", async () => {
    const pull = pullWith({ comments: [{ id: "c1", author: "me", body: "note", at: "2026-01-01T00:00:00Z", url: "" }] })
    expect(texts(pull)).toEqual([])
    expect(newEvents(pull, new Set(), { ...options, notifySelf: true })).toHaveLength(1)
  })

  test("commits of one author join, titles listed and line counts last", async () => {
    const commit = (oid: string, title: string) => ({ oid, author: "a", title, additions: 2, deletions: 1, at: `2026-01-01T00:00:0${oid}Z`, url: "" })
    const pull = pullWith({ commits: [commit("1", "old"), commit("2", "fix: one"), commit("3", "feat: two")] })
    expect(texts(pull, ["1"])).toEqual(["aさんがコミットしました。fix: one / feat: two (+4 −2)"])
  })

  test("reviews say what kind they are", async () => {
    const inline = { id: "rc", author: "reviewer", at: "", path: "src/a.ts", line: 12, hunk: "@@", body: "Why **this**?", url: "" }
    const review = (id: string, state: string, body: string, comments = [inline]) => ({ id, author: "b", state, body, at: `2026-01-01T00:00:0${id}Z`, url: "", comments })
    const pull = pullWith({
      reviews: [review("1", "APPROVED", "LGTM", []), review("2", "CHANGES_REQUESTED", "Please fix"), review("3", "COMMENTED", ""), review("4", "PENDING", "")],
    })
    expect(texts(pull)).toEqual([
      "bさんが承認しました。LGTM",
      "bさんが変更を依頼しました。指摘1件 Please fix",
      "bさんがコメントしました。src/a.ts:12 Why this?",
    ])
    const [, requested] = newEvents(pull, new Set(), options)
    expect(requested?.items.map(item => item.path ?? null)).toEqual([null, "src/a.ts"])
  })

  test("a reply that joins a review told already is told on its own", async () => {
    const comment = (id: string, author: string) => ({ id, author, at: "2026-01-01T00:00:09Z", path: "src/a.ts", line: 3, hunk: "", body: "Agreed", url: "" })
    const review = { id: "r", author: "b", state: "COMMENTED", body: "Look", at: "2026-01-01T00:00:00Z", url: "", comments: [comment("c1", "b")] }
    const replied = pullWith({ reviews: [{ ...review, comments: [comment("c1", "b"), comment("c2", "c"), comment("c3", "me")] }] })
    expect(texts(replied, ["r", "c1"])).toEqual(["cさんがコメントしました。src/a.ts:3 Agreed"])
  })

  test("a reply inside a review of mine is told, my own comments not", async () => {
    const comment = (id: string, author: string) => ({ id, author, at: "2026-01-01T00:00:09Z", path: "src/a.ts", line: 3, hunk: "", body: "Agreed", url: "" })
    const mine = { id: "r", author: "me", state: "COMMENTED", body: "Look", at: "2026-01-01T00:00:00Z", url: "", comments: [comment("c1", "me"), comment("c2", "c")] }
    expect(texts(pullWith({ reviews: [mine] }))).toEqual(["cさんがコメントしました。src/a.ts:3 Agreed"])
  })

  test("a failed check is notified once, with its failed step", async () => {
    const pull = pullWith({
      checks: [
        run("run:1", "CI / test", "Run npm test"),
        run("run:2", "CI / lint", null),
      ],
    })
    expect(texts(pull)).toEqual(["CI / testのCIが失敗しました。Run npm test"])
    expect(texts(pull, pullIds(pull))).toEqual([])
  })

  test("a failed check is told as of when it failed; one whose answer did not say goes with the newest of the rest", async () => {
    const comment = { id: "c1", author: "a", body: "hi", at: "2026-01-01T00:05:00Z", url: "" }
    const timed = pullWith({ comments: [comment], checks: [run("run:1", "CI / test", "Run npm test", "2026-01-01T00:01:00Z")] })
    expect(newEvents(timed, new Set(), options).map(event => [event.kind, event.at])).toEqual([
      ["ci", "2026-01-01T00:01:00Z"],
      ["comment", "2026-01-01T00:05:00Z"],
    ])
    const untimed = pullWith({ comments: [comment], checks: [run("run:1", "CI / test", "Run npm test")] })
    expect(newEvents(untimed, new Set(), options).find(event => event.kind === "ci")?.at).toBe("2026-01-01T00:05:00Z")
  })

  test("a merge is notified once", async () => {
    const pull = pullWith({ state: "MERGED", mergedBy: "me", closedAt: "2026-01-02T00:00:00Z" })
    expect(texts(pull)).toEqual(["#7 がマージされました。"])
    expect(texts(pull, [MERGED_ID])).toEqual([])
  })

  test("a close tells who closed it, and mine is not notified", async () => {
    const closed = { state: "CLOSED", closedAt: "2026-01-02T00:00:00Z" } as const
    expect(newEvents(pullWith({ ...closed, closedBy: "someone" }), new Set(), options).map(event => event.author)).toEqual(["someone"])
    expect(texts(pullWith({ ...closed, closedBy: "me" }))).toEqual([])
    expect(newEvents(pullWith({ ...closed, closedBy: "me" }), new Set(), { ...options, notifySelf: true }).map(event => event.author)).toEqual(["me"])
  })
})

test("snippet cuts long lines", async () => {
  expect(snippet("a".repeat(100), 10)).toBe(`${"a".repeat(9)}…`)
  expect(snippet("```\ncode\n```\n> quoted [link](http://x)")).toBe("quoted link")
})

test("plain drops control characters and bidirectional overrides", async () => {
  expect(plain("ok\u001b]0;title\u0007 \u202eevil\u001b[2J")).toBe("ok]0;title evil[2J")
})

test("mergeSeen keeps each id once, newest last", async () => {
  expect(mergeSeen(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"])
})

test("mergeSeen keeps every id GitHub lists now, past the limit", async () => {
  const ids = Array.from({ length: SEEN_LIMIT + 10 }, (_, index) => `id${index}`)
  expect(mergeSeen(["old"], ids)).toEqual(ids)
})

test("parsePullUrl and pullArgv name another host", async () => {
  const found = parsePullUrl("https://ghe.example/o/r/pull/3")
  expect(found).toEqual({ host: "ghe.example", owner: "o", repo: "r", number: 3 })
  expect(found && pullArgv(found).slice(0, 4)).toEqual(["gh", "api", "--hostname", "ghe.example"])
})

test("pullArgv sends the names as strings, so a repository named 2048 is not a number", async () => {
  const argv = pullArgv({ host: "github.com", owner: "o", repo: "2048", number: 3 })
  expect(argv[argv.indexOf("repo=2048") - 1]).toBe("-f")
  expect(argv[argv.indexOf("number=3") - 1]).toBe("-F")
})

test("parsePull reads checks of the newest commit", async () => {
  const answer = {
    data: {
      viewer: { login: "me" },
      repository: {
        pullRequest: {
          title: "T",
          url: "u",
          state: "OPEN",
          closedAt: null,
          mergedBy: null,
          comments: { nodes: [] },
          reviews: { nodes: [] },
          commits: { nodes: [{ commit: { oid: "x", messageHeadline: "m", additions: 1, deletions: 0, committedDate: "d", url: "", author: { name: "N", user: null } } }] },
          latest: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: {
                    contexts: {
                      nodes: [
                        {
                          __typename: "CheckRun",
                          databaseId: 5,
                          name: "test",
                          conclusion: "FAILURE",
                          detailsUrl: "",
                          checkSuite: { workflowRun: { workflow: { name: "CI" } } },
                          steps: { nodes: [{ name: "setup", conclusion: "SUCCESS" }, { name: "Run tests", conclusion: "FAILURE" }] },
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  }
  const pull = parsePull(ref, JSON.stringify(answer))
  expect(pull.commits[0]?.author).toBe("N")
  expect(pull.author).toBeNull()
  expect(pull.checks).toEqual([{ ...run("run:5", "CI / test", "Run tests"), actions: null }])
  expect(() => parsePull(ref, JSON.stringify({ errors: [{ message: "Bad credentials" }] }))).toThrow("Bad credentials")
})

test("parsePull reads who reviewed and who is asked to, a team by org/team; an answer from before leaves them unknown", async () => {
  const pullRequest = {
    latestOpinionatedReviews: { nodes: [{ state: "APPROVED", author: { login: "bob" } }, { state: "CHANGES_REQUESTED", author: null }] },
    reviewRequests: {
      nodes: [
        { requestedReviewer: { __typename: "User", login: "carol" } },
        { requestedReviewer: { __typename: "Team", combinedSlug: "o/core" } },
        // One GitHub hides (a team the token cannot read) is left out.
        { requestedReviewer: null },
      ],
    },
  }
  const pull = parsePull(ref, JSON.stringify({ data: { repository: { pullRequest } } }))
  expect(pull.verdicts).toEqual([
    { state: "APPROVED", author: "bob" },
    { state: "CHANGES_REQUESTED", author: null },
  ])
  expect(pull.requested).toEqual([
    { login: "carol", isTeam: false },
    { login: "o/core", isTeam: true },
  ])
  const kept = parsePull(ref, JSON.stringify({ data: { repository: { pullRequest: { latestOpinionatedReviews: { nodes: [{ state: "APPROVED" }] } } } } }))
  expect(kept.verdicts).toEqual([{ state: "APPROVED", author: null }])
  expect(kept.requested).toEqual([])
})

test("parsePull reads who opened it", async () => {
  const answer = { data: { viewer: { login: "me" }, repository: { pullRequest: { title: "T", url: "u", state: "OPEN", author: { login: "alice" } } } } }
  expect(parsePull(ref, JSON.stringify(answer)).author).toBe("alice")
})

describe("lateBy", () => {
  const at = "2026-01-01T00:00:00Z"
  const now = Date.parse(at)

  test("says how long ago an event happened once it is a minute or more", async () => {
    expect(lateBy({ kind: "comment", at }, now + 5 * 60_000)).toBe(5 * 60_000)
    expect(lateBy({ kind: "ci", at }, now + LATE_MS)).toBe(LATE_MS)
    expect(lateBy({ kind: "push", at }, now + 2 * 3600_000)).toBe(2 * 3600_000)
  })

  test("says nothing sooner than a minute, of a time to come (a clock behind GitHub's), or of a time not known", async () => {
    expect(lateBy({ kind: "comment", at }, now + LATE_MS - 1)).toBeUndefined()
    expect(lateBy({ kind: "comment", at }, now - 5 * 60_000)).toBeUndefined()
    expect(lateBy({ kind: "ci", at: "" }, now)).toBeUndefined()
  })

  test("says nothing of a pull request's commit, whose time is when it was made, not when it was pushed", async () => {
    expect(lateBy({ kind: "commit", at }, now + 3600_000)).toBeUndefined()
  })
})

describe("newEvents in English, the default", () => {
  const english = { nicknames: {}, notifySelf: false }
  const told = (pull: Pull, seen: string[] = []) => newEvents(pull, new Set(seen), english).map(event => event.text)

  test("each kind reads as a sentence, its detail after a colon", async () => {
    const inline = { id: "rc", author: "reviewer", at: "", path: "src/a.ts", line: 12, hunk: "@@", body: "Why **this**?", url: "" }
    const review = (id: string, state: string, body: string, comments = [inline]) => ({ id, author: "b", state, body, at: `2026-01-01T00:00:0${id}Z`, url: "", comments })
    const commit = (oid: string, title: string) => ({ oid, author: "a", title, additions: 2, deletions: 1, at: `2026-01-01T00:00:1${oid}Z`, url: "" })
    const pull = pullWith({
      comments: [{ id: "c1", author: null, body: "hi", at: "2026-01-01T00:00:00Z", url: "" }],
      reviews: [review("1", "APPROVED", "LGTM", []), review("2", "CHANGES_REQUESTED", "Please fix"), review("3", "COMMENTED", ""), review("4", "COMMENTED", "Notes", [inline, inline])],
      commits: [commit("1", "a"), commit("2", "b"), commit("3", "c"), commit("4", "d")],
      checks: [run("run:1", "CI / test", "Run npm test")],
    })
    expect(told(pull)).toEqual([
      "someone commented: hi",
      "b approved: LGTM",
      "b requested changes (1 comment): Please fix",
      "b commented: src/a.ts:12 Why this?",
      "b reviewed (2 comments): Notes",
      "a committed: a / b / c and 1 more (+8 −4)",
      "CI failed: CI / test: Run npm test",
    ])
  })

  test("a merge and a close with nothing more end in a full stop", async () => {
    expect(told(pullWith({ state: "MERGED", mergedBy: "me", closedAt: "2026-01-02T00:00:00Z" }))).toEqual(["#7 was merged."])
    expect(told(pullWith({ state: "CLOSED", closedBy: "someone", closedAt: "2026-01-02T00:00:00Z" }))).toEqual(["#7 was closed."])
  })
})
