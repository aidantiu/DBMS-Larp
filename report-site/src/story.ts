// Data for the story page (src/pages/index.astro). Every number is copied from the
// full report in src/sections/, which cites the results files it comes from.

export type Step = {
  id: string;
  name: string;
  group: 'Baseline' | 'Query efficiency' | 'Data organization' | 'Write and ranking efficiency' | 'Final mode';
  change: string;
  served?: number; // average requests per second served over the whole load ladder, failed loads included
  passing: string; // highest passing load on the 2-minute ladder
  finding: string;
  refs: number[];
};

export const steps: Step[] = [
  {
    id: 'A0', name: 'Baseline', group: 'Baseline',
    change: 'Names copied into every row, no indexes, page-number paging, one rank query per author and a new database connection for every request.',
    served: 0.7, passing: 'Below 100',
    finding: 'One channel-page query took 295.6 ms on its own. Under load, the test was stopped early: the client-side p95 had reached 22.9 seconds.',
    refs: [6, 3],
  },
  {
    id: 'A1', name: 'Connection pool', group: 'Query efficiency',
    change: 'Reuse database connections from a pool instead of opening one per request.',
    served: 18.2, passing: 'Below 100',
    finding: 'The first visible gain, but every query still scanned whole tables.',
    refs: [3],
  },
  {
    id: 'A1b', name: 'Dead rows removed', group: 'Data organization',
    change: 'Remove dead rows from the baseline tables with VACUUM FULL. A third of the message table was rows already deleted or replaced.',
    served: 16.7, passing: 'Below 100',
    finding: 'Average throughput did not rise: 16.7 against 18.2. Each step ran once, so a difference this small is not separated from run-to-run noise.',
    refs: [3, 7],
  },
  {
    id: 'A2', name: 'B-tree indexes', group: 'Query efficiency',
    change: 'Add sorted indexes on the columns that queries filter by.',
    served: 23.1, passing: 'Below 100',
    finding: 'The channel-page query fell from 295.6 ms to 0.163 ms: it read 51 rows through the index instead of scanning about 1.1 GB of pages. The system as a whole still failed 100 requests per second.',
    refs: [6, 10],
  },
  {
    id: 'A3', name: 'Keyset paging', group: 'Query efficiency',
    change: 'Load older messages by the last message ID shown instead of skipping rows.',
    served: 21.6, passing: 'Below 100',
    finding: 'Loading older history fell from 23.4 ms to 0.15 ms, and the hundredth page now costs the same as the first.',
    refs: [6],
  },
  {
    id: 'A4', name: 'One rank query per page', group: 'Query efficiency',
    change: 'Rank all 50 authors on a page in one query instead of one query each.',
    served: 27.3, passing: 'Below 100',
    finding: 'A channel page went from 51 queries to 2.',
    refs: [1],
  },
  {
    id: 'A5', name: 'Trigram search index', group: 'Query efficiency',
    change: 'Index substring search with three-character sequences.',
    served: 34.9, passing: 'Below 100',
    finding: 'Average throughput rose again; the system still failed the lowest load.',
    refs: [3],
  },
  {
    id: 'A6', name: 'Normalized tables', group: 'Data organization',
    change: 'Store each fact once (third normal form), with covering indexes that answer a query from the index alone.',
    served: 40.8, passing: 'Below 100',
    finding: 'A trade-off: renaming a server now updates one row instead of every copy, but the channel-page query became slower, about 1 ms instead of under 0.25 ms.',
    refs: [6],
  },
  {
    id: 'A7', name: 'Full-text search', group: 'Query efficiency',
    change: 'Replace substring search with full-text search, which matches whole words, so results can differ.',
    served: 67.9, passing: 'Below 100',
    finding: 'Throughput rose, yet every step so far had failed even 100 requests per second.',
    refs: [3],
  },
  {
    id: 'A8', name: '16 partitions', group: 'Data organization',
    change: 'Split the message table into 16 partitions by a hash of the channel ID, so a channel page reads only one of them.',
    served: 150.8, passing: '200',
    finding: 'The largest single rise of the whole ladder, from a step the plan expected to be near neutral at this data size. It was the first step to pass at all.',
    refs: [3, 1],
  },
  {
    id: 'A8b', name: 'Server ID in messages', group: 'Data organization',
    change: 'Copy each message’s server ID into the message, our one deliberate denormalization, so search within a server skips a join.',
    served: 201.7, passing: '200',
    finding: 'Throughput kept rising; the highest passing load stayed at 200.',
    refs: [3],
  },
  {
    id: 'A10', name: 'Batched writes', group: 'Write and ranking efficiency',
    change: 'Write new messages in batches of up to 500 rows or 15 ms, confirming each only after its batch is saved.',
    served: 226.0, passing: '200',
    finding: 'Search within a server reached its lowest time, 14.7 ms, down from 544.1 ms at the baseline.',
    refs: [6, 1],
  },
  {
    id: 'A11', name: 'Rank buckets', group: 'Write and ranking efficiency',
    change: 'Keep a count of players per 25-point rating band, so a rank in a large server need not scan every player.',
    served: 263.9, passing: '200',
    finding: 'The highest average throughput of the ladder, but not a free win: a single rank query was no faster in our samples, and one rating update slowed from 0.28 ms to 4.76 ms because a trigger now updates the band counts.',
    refs: [3, 6],
  },
  {
    id: 'Mode 2', name: 'Pool of 16 and gzip', group: 'Final mode',
    change: 'A11 with a pool of 16 connections, up from 12, and gzip-compressed responses. Both changed together, so neither is credited alone.',
    passing: '300',
    finding: 'At 300 requests per second, p95 latency was 71.9 ms and p99 211.2 ms. At 400, p95 jumped to 4.9 seconds.',
    refs: [5, 3],
  },
];

export const directions = [
  { name: 'Query efficiency', what: 'Connection pooling, indexes, keyset paging, batched ranking, search indexes', steps: 'A1, A2, A3, A4, A5, A7' },
  { name: 'Data organization', what: 'Dead-row cleanup, normalization, partitioning, one deliberate denormalization', steps: 'A1b, A6, A8, A8b' },
  { name: 'Write and ranking efficiency', what: 'Batched writes, rating-band counts', steps: 'A10, A11' },
];

// Reference numbers match the list at the end of the full report (/report/#references).
export const refHref = (n: number) => `/report/#ref-${n}`;
