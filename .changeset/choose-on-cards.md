---
"gh-inbox": minor
---

What to hand to Claude is now chosen on the cards of a pull request `/inbox pr` shows. Each card's first line starts with a `[ ]` that chooses it (`[x]`; a review with the threads in its card, `[-]` where only some are), and **Attach** (`a`) beside the buttons above the cards hands what is chosen to Claude with the next prompt you send, its count on it. A `[ ]` has no key of its own, so a key typed for the prompt chooses nothing, and it draws as wide chosen or not, so nothing moves under the pointer. The screen that listed the items is now **What Claude reads…** (`c`): it still unfolds all Claude reads of each and chooses them too, what the cards chose chosen there and the other way round.

`/inbox pr` で開いた PR のカードから、Claude に渡すものを直接選べるようにしました。カードの見出しの先頭の `[ ]` を押すと選ばれ（`[x]`。レビューはカードの中のスレッドもまとめて選び、一部だけのときは `[-]`）、カードの上のボタンの並びにある **添付する（N件）**（`a`）で、次に送るプロンプトと一緒に Claude に渡します。`[ ]` にはキーを割り当てていないので、プロンプトのつもりで打ったキーで選ばれることはありません。選んでも幅が変わらないので、押したところがずれることもありません。これまでの一覧の画面は **渡す全文を見る…**（`c`）になり、Claude に渡す全文を開いて確かめられます。ここでも選べて、カードで選んだものと同じものが選ばれています。
