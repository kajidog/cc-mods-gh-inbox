// What every session keeps in the shared store, so `/inbox log` lists the notices of other
// sessions and of the time no session was open.
import type { GhEvent, GhEventItem } from "../types"

import { mergeSeen } from "./events"

/** Each session's own notices, under `history:<session id>`: no session writes another's, so none is lost to a race. */
export const HISTORY_PREFIX = "history:"
/** Notices kept per session, the newest by when they happened. */
export const HISTORY_KEPT = 50
/** Sessions whose notices are kept, those written to last. */
export const HISTORIES_KEPT = 20
/** How many notices a session caught up while it was not the one showing them, under `missed:<session id>`. */
export const MISSED_PREFIX = "missed:"
/** The ids any session has seen, one key per pull request or `repo:host/owner/repo`, as a session's own seen ids are keyed. */
export const SHARED_SEEN_PREFIX = "shared-seen:"
// What no session has written to for this long is dropped: seen ids, so what came after is not caught up; a session's notices.
export const SHARED_KEPT_MS = 30 * 24 * 60 * 60 * 1000

export type SharedSeen = { at: number; ids: string[] }
/** What a session left under `missed:<session id>`. */
export type Missed = { at: number; count: number }
export type SessionHistory = { at: number; events: GhEvent[] }

const isEvent = (value: unknown): value is GhEvent => {
  if (typeof value !== "object" || value === null) return false
  const { id, pull, text, url, at } = value as Record<string, unknown>
  return typeof id === "string" && typeof pull === "string" && typeof text === "string" && typeof url === "string" && typeof at === "string"
}

export function toSessionHistory(value: unknown): SessionHistory | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { at, events } = value as { at?: unknown; events?: unknown }
  if (typeof at !== "number" || !Array.isArray(events)) return undefined
  return { at, events: events.filter(isEvent) }
}

export function toMissed(value: unknown): Missed | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { at, count } = value as { at?: unknown; count?: unknown }
  return typeof at === "number" && typeof count === "number" ? { at, count } : undefined
}

export function toSharedSeen(value: unknown): SharedSeen | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { at, ids } = value as { at?: unknown; ids?: unknown }
  if (typeof at !== "number" || !Array.isArray(ids)) return undefined
  return { at, ids: ids.filter((id): id is string => typeof id === "string") }
}

// `pull` names no host: the URL's tells apart the same repository on two hosts.
const hostOf = (url: string) => /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? ""
// A merge or a close is `merged:#n` or `closed:#n` from a registered repository, `state:merged` or `state:closed` from the branch's pull request.
const sameId = (id: string) => id.replace(/^(merged|closed):#\d+$/, "state:$1")
const eventKey = (event: GhEvent) => `${hostOf(event.url)}|${event.pull}|${sameId(event.id)}`

// The comments and commits a notice tells, by their GitHub URL: the branch's pull request tells a review with its line
// comments or a run of commits as one notice, a registered repository a line comment or a push as another.
const partsOf = (event: GhEvent) =>
  (Array.isArray(event.items) ? event.items : []).map(item => item.url ?? "").filter(url => url !== "")

/**
 * The `added` that `held` does not hold yet, each once. One whose comments and commits are all told by another
 * is the same; one telling more than another (a review with its approval and line comments, the line comment
 * alone) is kept over it, whichever came first.
 */
export function unheld(held: readonly GhEvent[], added: readonly GhEvent[]): GhEvent[] {
  const keys = new Set(held.map(eventKey))
  const parts = new Set(held.flatMap(partsOf))
  const told = new Set<GhEvent>()
  // The ones telling the most claim their parts first.
  const byParts = added.map((event, index) => ({ event, index, own: partsOf(event) })).sort((a, b) => b.own.length - a.own.length || a.index - b.index)
  for (const { event, own } of byParts) {
    const key = eventKey(event)
    if (keys.has(key) || (own.length > 0 && own.every(url => parts.has(url)))) continue
    keys.add(key)
    for (const url of own) parts.add(url)
    told.add(event)
  }

  return added.filter(event => told.has(event))
}

/** Every session's notices together, each once. */
export const mergeHistories = (histories: readonly (readonly GhEvent[])[]) => unheld([], histories.flat())

/** The characters of what was said a notice keeps in the log, all its parts together. */
export const BODY_KEPT = 2000

/**
 * A notice's parts as the log keeps them: the URLs `unheld` compares, and what each says (where a line comment
 * is) for the log to unfold, `BODY_KEPT` characters at most of all of them, `…` where one is cut; no diff hunk.
 */
export function keptItems(event: GhEvent, kept = BODY_KEPT): GhEventItem[] {
  let left = kept
  const items: GhEventItem[] = []
  for (const item of Array.isArray(event.items) ? event.items : []) {
    const url = typeof item.url === "string" ? item.url : ""
    if (url === "") continue
    const said = typeof item.body === "string" ? item.body.replace(/<!--[\s\S]*?-->/g, "").trim() : ""
    const body = said.length <= left ? said : left > 1 ? `${said.slice(0, left - 1)}…` : ""
    left -= body.length
    items.push({
      body,
      url,
      ...(typeof item.path === "string" ? { path: item.path } : {}),
      ...(typeof item.line === "number" || item.line === null ? { line: item.line } : {}),
    })
  }

  return items
}

/** What a session keeps of its notices: the newest `HISTORY_KEPT`, their parts as `keptItems` keeps them. */
export const toKept = (events: readonly GhEvent[], now: number): SessionHistory => ({
  at: now,
  events: latest(unheld([], events), HISTORY_KEPT).map(event => ({ ...event, items: keptItems(event) })),
})

/** When the newest of a session's notices happened, or when it was written where none says. */
export function newestAt(history: SessionHistory): number {
  const times = history.events.map(event => Date.parse(event.at)).filter(at => !Number.isNaN(at))
  return times.length === 0 ? history.at : Math.max(...times)
}

/** `seen` with `ids` added, looked at `now`. */
export const addSharedSeen = (seen: SharedSeen | undefined, ids: readonly string[], now: number): SharedSeen => ({
  at: now,
  ids: mergeSeen(seen?.ids ?? [], ids),
})

/** The newest `count` of `history`, oldest first by when they happened; one with no time goes with the one added before it. */
export function latest(history: readonly GhEvent[], count: number): GhEvent[] {
  let before = Number.NEGATIVE_INFINITY
  const timed = history.map((event, index) => {
    const at = Date.parse(event.at)
    if (!Number.isNaN(at)) before = at
    return { event, index, at: before }
  })
  timed.sort((a, b) => a.at - b.at || a.index - b.index)

  return timed.slice(-count).map(({ event }) => event)
}

/** One notice as `/inbox log` lists it: `url` empty where it has none, `when` as `t.paren` wrote it or empty. */
export type LogRow = { text: string; url: string; when: string }

/** `/inbox log`'s text: each notice on a line, its URL and when it happened under it. */
export const logText = (rows: readonly LogRow[]) => rows.map(row => `${row.text}\n  ${row.url}${row.when}`).join("\n")

/** The rows `logText` wrote, or undefined for any other text. */
export function parseLog(text: string): LogRow[] | undefined {
  const lines = text.split("\n")
  if (lines.length % 2 !== 0) return undefined
  const rows: LogRow[] = []
  for (let i = 0; i < lines.length; i += 2) {
    const match = /^ {2}(\S*?)((?: \(|（).*)?$/.exec(lines[i + 1] ?? "")
    if (match === null) return undefined
    rows.push({ text: lines[i] ?? "", url: match[1] ?? "", when: match[2] ?? "" })
  }

  return rows
}

/**
 * A notice's `[short name] ` of its registered repository, and what follows it; `label` empty where it has none.
 * `known` is the short name it was made with, null for a notice made with none (a nickname in brackets is no
 * short name); only a notice kept from before either was kept (undefined) is read as it reads.
 */
export function splitLabel(text: string, known?: string | null): { label: string; rest: string } {
  const named = known === undefined || known === null ? "" : `[${known}]`
  const label = known === undefined ? (/^\[[^\]]*\](?= )/.exec(text)?.[0] ?? "") : named !== "" && text.startsWith(`${named} `) ? named : ""
  return { label, rest: text.slice(label.length) }
}

/**
 * `text` with `note` put where it says what was done: after its head (who did what, its short name in brackets
 * before it), so a toast that cuts a long line short still shows it, ahead of what a person wrote. Where the text no
 * longer starts with the head it was made with (a hook rewrote it), at its end.
 */
export function withNote(text: string, made: { head?: string; label?: string }, note: string): string {
  const { head } = made
  if (note === "" || head === undefined || head === "") return `${text}${note}`
  const { label, rest } = splitLabel(text, made.label ?? null)
  const lead = label.length + (rest.length - rest.trimStart().length)
  if (!text.startsWith(head, lead)) return `${text}${note}`
  const at = lead + head.length
  return `${text.slice(0, at)}${note}${text.slice(at)}`
}

/** The repository a notice came from: `owner/repo`, its pull request's number left off. */
export const repoOfEvent = (event: Pick<GhEvent, "pull">) => event.pull.replace(/#\d+$/, "")

/** A repository the log can be narrowed to, and the short name its button shows. */
export type LogRepo = { repo: string; label: string }

/**
 * The repositories `history` has notices of, the one with the newest first: each named as `labels` names it (the
 * registered repository's short name), else as its newest notice was labelled (a watched pull request's number
 * left off), else by the repository's name.
 */
export function logRepos(history: readonly GhEvent[], labels: ReadonlyMap<string, string>): LogRepo[] {
  const repos = new Map<string, string>()
  for (const event of latest(history, history.length).reverse()) {
    const repo = repoOfEvent(event)
    if (repo === "" || repos.has(repo)) continue
    repos.set(repo, labels.get(repo) ?? event.label?.replace(/#\d+$/, "") ?? repo.slice(repo.indexOf("/") + 1))
  }

  return [...repos].map(([repo, label]) => ({ repo, label }))
}

/** The repository `word` names, by its short name, its name or `owner/repo`, case aside; undefined where none is. */
export function findLogRepo(repos: readonly LogRepo[], word: string): LogRepo | undefined {
  const wanted = word.toLowerCase()
  const names = (one: LogRepo) => [one.label, one.repo, one.repo.slice(one.repo.indexOf("/") + 1)].map(name => name.toLowerCase())
  return repos.find(one => names(one).includes(wanted))
}
