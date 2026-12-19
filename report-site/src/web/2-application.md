---
id: application
title: Application
lede: "Our test subject is a chat app for gaming communities, in which every message shows where its author stands on the server's leaderboard."
---

<figure>
  <img src="/app-channel.png" alt="A channel page: messages on the left with each author's rank and rating, and the server leaderboard on the right." />
  <figcaption>Figure 1. A channel page in our app. Each author shows a rank and rating, and the server's leaderboard sits on the right. Synthetic test data.</figcaption>
</figure>

We built the app to give the database a realistic workload of reads, writes and rankings. Players chat in channels that belong to servers, as on Discord. They also play matches, and each match changes their matchmaking rating (MMR) in that server. Every message shows its author's current rank among all members of the server, so opening a channel needs both the messages and fresh ranks [[1]](#ref-1).

A player's rank, exact when read, is one plus the number of players in the same server with a higher rating, and on equal ratings the higher user ID ranks first [[1]](#ref-1).
