---
id: how-it-works
title: How a channel page is served
lede: "In Mode 2, opening a channel costs two indexed queries instead of 51 table scans."
---

1. The browser asks the Go API for a channel's latest page. The API takes a database connection from a pool of 16 instead of opening a new one.
2. The first query reads the 50 newest messages from the channel's partition through an index on channel and message ID, and stops after 51 rows: the 50 shown plus one that tells the app an older page exists.
3. The second query ranks all 50 authors at once. It uses a window function, which numbers the server's players by rating in one pass, with the higher user ID winning ties.
4. In large servers, the API counts ranks from rating bands instead. A rank is the number of players in higher rating bands, plus those ahead within the author's own band, plus one. Each band covers 25 rating points, and its count changes in the same transaction as the rating, so ranks stay exact.
5. The API returns the page compressed with gzip.

Loading older messages asks for messages with an ID below the last one shown, so the hundredth page costs the same as the first. A sent message waits in a batch of up to 500 rows or 15 ms, whichever comes first, and the API confirms it only after the batch is saved [[1]](#ref-1).
