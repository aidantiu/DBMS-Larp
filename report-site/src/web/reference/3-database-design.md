---
id: database-design
title: Database design
lede: "Mode 2 stores each fact once, splits messages into 16 partitions and keeps a count of players per rating band beside the ratings."
---

<figure>
  <img src="/figures/schema.svg" alt="Entity-relationship diagram of the Mode 2 schema with nine tables." />
  <figcaption>Figure 7. Mode 2 schema. Forks mark the many side of each relationship [<a href="#ref-9">9</a>].</figcaption>
</figure>

Each table holds one kind of fact, keyed by what identifies it. Ratings are keyed by server and user, so a player has one rating in each server they join [[1]](#ref-1).

Mode 1 starts from three wide tables, `messages_raw`, `player_stats_raw` and `matches_raw`, which copy names and IDs into every row. Each copied column depends on something other than the whole key, which is what second and third normal form forbid:

| Baseline column | Depends on | Normal form broken | Stored in Mode 2 as |
| --- | --- | --- | --- |
| `messages_raw.channel_name` | `channel_id`, part of the key | Second | `channels.name` |
| `messages_raw.server_id` | `channel_id`, part of the key | Second | `channels.server_id` |
| `messages_raw.author_name` | `author_id`, not a key | Third | `users.username` |
| `messages_raw.server_name` | `server_id`, not a key | Third | `servers.name` |
| `player_stats_raw.server_name` | `server_id`, part of the key | Second | `servers.name` |
| `player_stats_raw.user_name` | `user_id`, part of the key | Second | `users.username` |
| `matches_raw.server_name` | `server_id`, not a key | Third | `servers.name` |

<p class="caption">Table 4. Dependencies removed by normalization. The <code>messages_raw</code> key is (<code>channel_id</code>, <code>id</code>), the <code>player_stats_raw</code> key is (<code>server_id</code>, <code>user_id</code>) and the <code>matches_raw</code> key is <code>id</code> [<a href="#ref-9">9</a>].</p>

In the baseline, renaming a server means rewriting every message, rating and match that copies its name. In Mode 2, it updates one row.

Messages are split by a hash of the channel ID into 16 partitions, so a channel page reads only one of them. Step A8b copies the server ID into each message, our one deliberate denormalization, so a search within a server does not join through the channel table. Search still reads all 16 partitions, because they divide messages by channel, not by server [[6]](#ref-6), [[1]](#ref-1).

| Index | Serves |
| --- | --- |
| `messages (channel_id, id)`, the primary key | Channel pages and older history |
| `messages (server_id, id)` | Search within one server |
| GIN (inverted) index on `content_tsv` | Full-text word search |
| `player_ratings (server_id, mmr, user_id)` | Ranks and leaderboards, read from the index alone |

<p class="caption">Table 5. Mode 2 indexes and the queries they serve [<a href="#ref-9">9</a>].</p>

One query ranks every author on a page. It numbers the server's players by rating, then keeps the authors on the page:

```sql
SELECT user_id, mmr, rank
FROM (
  SELECT user_id, mmr,
         row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank
  FROM player_ratings
  WHERE server_id = $1
) ranked
WHERE user_id = ANY($2);
```

<p class="caption">Listing 2. Rank query for every author on a page [<a href="#ref-1">1</a>].</p>

In large servers, this scan grows with the number of players. The `rating_buckets` table counts the players in each 25-point rating band, and a trigger updates it in the same transaction as every rating change. A rank is then the count in higher bands, plus the players ahead within the author's band, plus one, and stays exact [[1]](#ref-1).

Writes rely on transactions to stay correct under load:

- A match result is one transaction: the match, every player's new rating, the rating-band counts and the match's summary chat message commit together or not at all.
- The transaction locks the players' rating rows in ascending user ID order. Two matches that share players always lock in the same order, so they cannot deadlock.
- Each match carries a unique `idempotency_key`. A retried request returns the first result instead of counting the match twice.
- New messages are batch-written, as described in How a channel page is served. Each sender is answered only after its batch commits, and if a batch fails, every request in it gets an error.

No deadlocks were recorded in the Mode 2 runs [[4]](#ref-4).
