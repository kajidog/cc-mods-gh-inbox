import { expect, test } from "claude-code/testing"

import type { GhEvent } from "../types"

import { BODY_KEPT, HISTORY_KEPT, keptItems, latest, mergeHistories, toKept, unheld, withNote } from "../hooks/history"

const event = (id: string, at: string, pull = "o/r#1", url = "https://github.com/o/r/pull/1"): GhEvent => ({
  id,
  kind: "comment",
  pull,
  author: "a",
  at,
  text: id,
  url,
  items: [{ body: "long body", url: `${url}#${pull}-${id}` }],
})

test("a notice another session listed already is listed once, the same repository on another host apart", async () => {
  const held = [event("1", "2026-10-16T00:00:00Z")]
  const added = [
    event("1", "2026-10-16T00:00:00Z"),
    event("1", "2026-10-16T00:00:00Z", "o/r#2"),
    event("1", "2026-10-16T00:00:00Z", "o/r#1", "https://ghe.example.com/o/r/pull/1"),
    event("2", "2026-10-16T01:00:00Z"),
  ]
  expect(unheld(held, added).map(one => `${one.url} ${one.pull} ${one.id}`)).toEqual([
    "https://github.com/o/r/pull/1 o/r#2 1",
    "https://ghe.example.com/o/r/pull/1 o/r#1 1",
    "https://github.com/o/r/pull/1 o/r#1 2",
  ])
  expect(mergeHistories([held, added])).toHaveLength(4)
})

test("a merge told by the branch's pull request and by its registered repository is listed once", async () => {
  const fromPull = [event("state:merged", "2026-10-16T00:00:00Z", "o/r#3"), event("state:closed", "2026-10-16T00:00:00Z", "o/r#4")]
  const fromRepo = [event("merged:#3", "2026-10-16T00:00:00Z", "o/r#3"), event("closed:#4", "2026-10-16T00:00:00Z", "o/r#4")]
  expect(mergeHistories([fromPull, fromRepo])).toHaveLength(2)
})

test("a session keeps its newest notices by when they happened, an old batch caught up late included, with what they said", async () => {
  const recent = Array.from({ length: HISTORY_KEPT }, (_, i) => event(`new${i}`, `2026-10-17T00:00:${String(i % 60).padStart(2, "0")}Z`))
  const old = Array.from({ length: 10 }, (_, i) => event(`old${i}`, "2026-10-01T00:00:00Z"))
  const kept = toKept([...recent, ...old], 5)
  expect(kept.at).toBe(5)
  expect(kept.events).toHaveLength(HISTORY_KEPT)
  expect(kept.events.some(one => one.id.startsWith("old"))).toBe(false)
  expect(kept.events.every(one => one.items.length === 1 && one.items.every(item => item.body === "long body" && item.url !== ""))).toBe(true)
})

test("the log keeps what a notice said, its line comments' places, no hunk, and cuts it all at BODY_KEPT", async () => {
  const review = {
    ...event("PRR_1", "2026-10-16T00:00:00Z"),
    kind: "review" as const,
    items: [
      { body: "Summary <!-- bot -->\nsecond line", url: "u1" },
      { body: "x".repeat(BODY_KEPT), path: "a.ts", line: 3, hunk: "@@ -1 +1 @@", url: "u2" },
      { body: "dropped", url: "u3" },
      { body: "no url" },
    ],
  }
  const items = keptItems(review)
  expect(items.map(item => item.url)).toEqual(["u1", "u2", "u3"])
  expect(items[0]).toEqual({ body: "Summary \nsecond line", url: "u1" })
  expect(items[1]).toMatchObject({ path: "a.ts", line: 3 })
  expect(items[1]).not.toHaveProperty("hunk")
  expect(items[1]?.body.endsWith("…")).toBe(true)
  expect(items.reduce((sum, item) => sum + item.body.length, 0)).toBe(BODY_KEPT)
  expect(items[2]?.body).toBe("")
})

test("a review told with its line comments and the line comment told alone are listed once; so are a run of commits and their push", async () => {
  const comment = "https://github.com/o/r/pull/3#discussion_r1"
  const commit = (sha: string) => `https://github.com/o/r/commit/${sha}`
  const fromPull: GhEvent[] = [
    { ...event("PRR_1", "2026-10-16T00:00:00Z", "o/r#3"), kind: "review", items: [{ body: "", url: comment }] },
    { ...event("c2", "2026-10-16T01:00:00Z", "o/r#3"), kind: "commit", items: [{ body: "", url: commit("c1") }, { body: "", url: commit("c2") }] },
  ]
  const fromRepo: GhEvent[] = [
    { ...event("PRRC_1", "2026-10-16T00:00:00Z", "o/r#3"), items: [{ body: "", url: comment }] },
    { ...event("event:9", "2026-10-16T01:00:00Z", "o/r"), kind: "push", items: [{ body: "", url: commit("c1") }, { body: "", url: commit("c2") }] },
    // Another comment of the same pull request is another notice.
    { ...event("PRRC_2", "2026-10-16T02:00:00Z", "o/r#3"), items: [{ body: "", url: "https://github.com/o/r/pull/3#discussion_r2" }] },
  ]
  expect(mergeHistories([fromPull, fromRepo]).map(one => one.id)).toEqual(["PRR_1", "c2", "PRRC_2"])
  // What a session keeps still tells them apart.
  expect(mergeHistories([toKept(fromPull, 1).events, toKept(fromRepo, 1).events]).map(one => one.id)).toEqual(["PRR_1", "c2", "PRRC_2"])
})

test("a notice telling more than another is kept over it, whichever was listed first", async () => {
  const comment = "https://github.com/o/r/pull/3#discussion_r1"
  const lineComment = { ...event("PRRC_1", "2026-10-16T00:00:00Z", "o/r#3"), items: [{ body: "", url: comment }] }
  const review: GhEvent = {
    ...event("PRR_1", "2026-10-16T00:00:00Z", "o/r#3"),
    kind: "review",
    items: [
      { body: "", url: "https://github.com/o/r/pull/3#pullrequestreview-1" },
      { body: "", url: comment },
    ],
  }
  expect(mergeHistories([[lineComment], [review]]).map(one => one.id)).toEqual(["PRR_1"])
  expect(mergeHistories([[review], [lineComment]]).map(one => one.id)).toEqual(["PRR_1"])
})

test("latest lists by when it happened, one with no time beside the one added before it", async () => {
  const history = [event("b", "2026-10-16T02:00:00Z"), event("none", ""), event("a", "2026-10-16T01:00:00Z"), event("c", "2026-10-16T03:00:00Z")]
  expect(latest(history, 10).map(one => one.id)).toEqual(["a", "b", "none", "c"])
  expect(latest(history, 2).map(one => one.id)).toEqual(["none", "c"])
})

test("withNote puts a note after who did what, its short name before it, ahead of what was written", () => {
  const comment = { head: "someoneさんが #3 にコメントしました", label: "r" }
  expect(withNote("[r] someoneさんが #3 にコメントしました。Looks good", comment, "（5分前）")).toBe("[r] someoneさんが #3 にコメントしました（5分前）。Looks good")
  expect(withNote("someone commented: Looks good", { head: "someone commented" }, " (5m ago)")).toBe("someone commented (5m ago): Looks good")
  // A notice that is its head alone, and one of a watched pull request, named by its number too.
  expect(withNote("#7 was merged.", { head: "#7 was merged" }, " (2h ago)")).toBe("#7 was merged (2h ago).")
  expect(withNote("[tts#20] bさんが承認しました。LGTM", { head: "bさんが承認しました", label: "tts#20" }, "（1分前）")).toBe("[tts#20] bさんが承認しました（1分前）。LGTM")
})

test("withNote puts it at the end of a line that no longer starts with its head, or was kept with none; nothing for no note", () => {
  const comment = { head: "someoneさんが #3 にコメントしました", label: "r" }
  expect(withNote("★ [r] someoneさんが #3 にコメントしました。Looks good", comment, "（5分前）")).toBe("★ [r] someoneさんが #3 にコメントしました。Looks good（5分前）")
  expect(withNote("[r] someoneさんが #3 にコメントしました。Looks good", {}, "（5分前）")).toBe("[r] someoneさんが #3 にコメントしました。Looks good（5分前）")
  expect(withNote("[r] someoneさんが #3 にコメントしました。Looks good", comment, "")).toBe("[r] someoneさんが #3 にコメントしました。Looks good")
})
