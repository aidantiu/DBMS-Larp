---
id: conclusion
title: Conclusion
lede: Without changing its hardware, a database that could not hold 100 requests per second within its targets held 300.
---

We did not reach the 1,000 requests per second we planned. Instead, we can show which changes moved the result, by how much, and where the evidence is.

Four findings carry beyond this project. Indexes and keyset paging fixed single queries, turning tens to hundreds of milliseconds into fractions of one [[6]](#ref-6). Query shape also mattered: one rank query per page replaced 50 [[1]](#ref-1). In single runs per step, the largest system-level gain came from partitioning, a step we expected to change little, which shows why each change must be measured rather than assumed [[3]](#ref-3). Finally, the tuned database ran out of CPU while memory still had room, the opposite of what we expected [[4]](#ref-4).

Every number in this report traces to a file in our repository, so another team can rerun the test and check our claims [[9]](#ref-9).
