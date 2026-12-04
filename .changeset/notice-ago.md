---
"gh-inbox": minor
---

A notice that shows a minute or more after its event happened says how long ago, after its line (`alice commented: Isn't this null check unneeded? (5m ago)`), whichever channel shows it: a toast, a dim line, a desktop notification, or a row, where it follows what was done on the first line, dim, and stays as it was when the notice showed. A repository's events can take hours to come through GitHub's Events API, and the check interval holds back the rest: the notice now says so. A pull request's commits do not say it, their time being when the commit was made, not when it was pushed. A failed check of a pull request is now told, and kept in `/inbox log`, as of when it failed, not as of the newest other event of the same check. The `text` that hooks on `inbox.notify` and `inbox.notified` get leaves the time out, so a mod reading it aloud does not read it.

イベントが起きてから1分以上たって出す通知に、何分前かを添えるようにしました（`Aさんがコメントしました。この null チェック不要では（5分前）`）。トースト・薄い行・デスクトップ通知では文の最後に、`row` では1行目の何をしたかのあとに薄く出し、あとで見ても通知したときの値のままです。登録したリポジトリのイベントは Events API を通るので届くまでに何時間もかかることがあり、ほかのものも確認の間隔だけ遅れます。それが通知を見て分かるようになります。PR のコミットには添えません（分かるのはコミットを作った時刻で、push された時刻ではないため）。PR の CI の失敗は、同じ確認で届いたほかのイベントの時刻ではなく、失敗した時刻で通知し、`/inbox log` にもその時刻で残します。`inbox.notify` と `inbox.notified` のフックに渡す `text` には何分前かを含めないので、読み上げる mod が時刻まで読むことはありません。
