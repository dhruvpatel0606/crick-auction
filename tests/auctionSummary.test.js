import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadAuctionSummary,
  parseFirestoreSummaryTeams,
  parseRtdbSummaryTeams,
  parseSupabaseSummaryAuction,
  parseSupabaseSummaryTeams,
  withSummaryTimeout,
} from '../src/lib/auctionSummary.js';

test('parseRtdbSummaryTeams normalizes object squads and numeric fields', () => {
  const teams = parseRtdbSummaryTeams('DDGBY3', {
    DDGBY3_u1: {
      userId: 'u1',
      teamId: 'MI',
      teamName: 'Mumbai Indians',
      budgetRemaining: 0,
      spent: '120',
      squad: { 0: { id: 'p1', bid: 10 }, 1: { id: 'p2', bid: 5 } },
    },
  });

  assert.equal(teams.length, 1);
  assert.equal(teams[0].id, 'DDGBY3_u1');
  assert.equal(teams[0].budgetRemaining, 0);
  assert.equal(teams[0].spent, 120);
  assert.deepEqual(teams[0].squad, [
    { id: 'p1', bid: 10 },
    { id: 'p2', bid: 5 },
  ]);
});

test('parseSupabaseSummaryAuction and parseSupabaseSummaryTeams map snake_case fields', () => {
  const auction = parseSupabaseSummaryAuction({
    id: 'DDGBY3',
    host_id: 'h1',
    host_name: 'Host',
    status: 'completed',
    auction_type: 'sprint11',
    squad_limit: 11,
    overseas_limit: 4,
    players: [{ id: 'h1', team: 'CSK' }],
    settings: { budget: 90, bidTimer: 10 },
  });
  const teams = parseSupabaseSummaryTeams([
    {
      id: 'DDGBY3_h1',
      auction_id: 'DDGBY3',
      user_id: 'h1',
      team_id: 'CSK',
      team_name: 'Chennai Super Kings',
      budget_remaining: 45,
      spent: 45,
      squad: [{ id: 'p1', bid: 45 }],
    },
  ]);

  assert.equal(auction.squadLimit, 11);
  assert.equal(auction.overseasLimit, 4);
  assert.equal(teams[0].teamId, 'CSK');
  assert.equal(teams[0].budgetRemaining, 45);
});

test('parseFirestoreSummaryTeams normalizes object squads on legacy docs', () => {
  const teams = parseFirestoreSummaryTeams([
    {
      id: 't1',
      data: () => ({
        teamId: 'RCB',
        squad: { a: { id: 'p3', bid: 8 } },
      }),
    },
  ]);
  assert.equal(teams[0].id, 't1');
  assert.deepEqual(teams[0].squad, [{ id: 'p3', bid: 8 }]);
});

test('loadAuctionSummary falls back to Supabase when RTDB errors or times out', async () => {
  const result = await loadAuctionSummary({
    hasUser: true,
    readRtdb: async () => {
      throw new Error('RTDB summary fetch timed out.');
    },
    readSupabase: async () => ({
      auction: { id: 'DDGBY3', status: 'completed' },
      teams: [{ id: 't1', teamId: 'MI', squad: [] }],
      teamsError: null,
    }),
    readFirestore: async () => {
      throw new Error('should not reach firestore');
    },
  });

  assert.equal(result.error, null);
  assert.equal(result.auction.id, 'DDGBY3');
  assert.equal(result.teams.length, 1);
});

test('loadAuctionSummary allows unauthenticated users to load archived Supabase summaries', async () => {
  let rtdbCalled = false;
  const result = await loadAuctionSummary({
    hasUser: false,
    readRtdb: async () => {
      rtdbCalled = true;
      return { auction: null, teams: [] };
    },
    readSupabase: async () => ({
      auction: { id: 'DDGBY3', status: 'completed' },
      teams: [{ id: 't1', teamId: 'CSK', squad: [] }],
      teamsError: null,
    }),
  });

  assert.equal(rtdbCalled, false);
  assert.equal(result.error, null);
  assert.equal(result.auction.id, 'DDGBY3');
});

test('loadAuctionSummary prompts guest sign-in for unauthenticated users only when archive is absent', async () => {
  const result = await loadAuctionSummary({
    hasUser: false,
    readRtdb: async () => ({ auction: null, teams: [] }),
    readSupabase: async () => ({ auction: null, teams: [], teamsError: null }),
  });

  assert.equal(result.auction, null);
  assert.equal(result.error, 'Sign in as a guest to view this auction summary.');
});

test('loadAuctionSummary distinguishes fetch errors from missing summaries', async () => {
  const networkError = new Error('network down');
  const failed = await loadAuctionSummary({
    hasUser: true,
    readRtdb: async () => {
      throw networkError;
    },
    readSupabase: async () => {
      throw new Error('supabase offline');
    },
    readFirestore: async () => ({ auction: null, teams: [] }),
  });
  assert.equal(failed.error, 'Could not load the auction summary. Please try again.');
  assert.ok(failed.errorCause);

  const missing = await loadAuctionSummary({
    hasUser: true,
    readRtdb: async () => ({ auction: null, teams: [] }),
    readSupabase: async () => ({ auction: null, teams: [], teamsError: null }),
    readFirestore: async () => ({ auction: null, teams: [] }),
  });
  assert.equal(missing.error, 'Auction summary not found.');
  assert.equal(missing.errorCause, null);

  const missingSchema = await loadAuctionSummary({
    hasUser: true,
    readRtdb: async () => ({ auction: null, teams: [] }),
    readSupabase: async () => {
      const err = new Error("Could not find the table 'public.auctions' in the schema cache");
      err.code = 'PGRST205';
      throw err;
    },
    readFirestore: async () => ({ auction: null, teams: [] }),
  });
  assert.equal(missingSchema.error, 'Auction summary not found.');
  assert.equal(missingSchema.errorCause, null);
});

test('loadAuctionSummary supplements RTDB room with Supabase teams when RTDB teams are empty', async () => {
  const result = await loadAuctionSummary({
    hasUser: true,
    readRtdb: async () => ({
      auction: { id: 'DDGBY3', status: 'completed' },
      teams: [],
    }),
    readSupabase: async () => ({
      auction: { id: 'DDGBY3', status: 'completed' },
      teams: [{ id: 't1', teamId: 'RR', squad: [{ id: 'p1', bid: 2 }] }],
      teamsError: null,
    }),
  });

  assert.equal(result.error, null);
  assert.equal(result.auction.id, 'DDGBY3');
  assert.equal(result.teams[0].teamId, 'RR');
});

test('withSummaryTimeout rejects hung promises after the deadline', async () => {
  await assert.rejects(
    withSummaryTimeout(new Promise(() => {}), 20, 'Timed out'),
    /Timed out/,
  );
});

