import { toFiniteNumber } from './auctionDisplay.js';

/** Normalize a team squad field (array or Firebase object map) into an array. */
export const normalizeSummarySquad = (rawSquad) => {
  if (Array.isArray(rawSquad)) return rawSquad;
  return rawSquad ? Object.values(rawSquad) : [];
};

/** Parse RTDB `auctions/{id}/teams` snapshot value into summary team records. */
export const parseRtdbSummaryTeams = (auctionId, teamsObj = {}) =>
  Object.entries(teamsObj || {}).map(([docId, team]) => ({
    id: docId,
    auctionId,
    userId: team?.userId,
    teamId: team?.teamId,
    teamName: team?.teamName,
    budgetRemaining: team?.budgetRemaining ?? null,
    spent: toFiniteNumber(team?.spent, 0),
    squad: normalizeSummarySquad(team?.squad),
  }));

/** Parse a Supabase `auctions` row into the UI auction shape. */
export const parseSupabaseSummaryAuction = (data) => {
  if (!data) return null;
  return {
    id: data.id,
    hostId: data.host_id,
    hostName: data.host_name,
    status: data.status || 'completed',
    auctionType: data.auction_type || 'mega',
    squadLimit: toFiniteNumber(data.squad_limit, 25),
    overseasLimit: toFiniteNumber(data.overseas_limit, 8),
    players: data.players || [],
    settings: data.settings || { budget: 120, bidTimer: 10 },
  };
};

/** Parse Supabase `teams` rows into summary team records. */
export const parseSupabaseSummaryTeams = (teamsData = []) =>
  (teamsData || []).map((team) => ({
    id: team.id,
    auctionId: team.auction_id,
    userId: team.user_id,
    teamId: team.team_id,
    teamName: team.team_name,
    budgetRemaining: team.budget_remaining ?? null,
    spent: toFiniteNumber(team.spent, 0),
    squad: normalizeSummarySquad(team.squad),
  }));

/** Parse Firestore `teams` documents into summary team records. */
export const parseFirestoreSummaryTeams = (docs = []) =>
  (docs || []).map((docSnap) => {
    const data = typeof docSnap.data === 'function' ? docSnap.data() : docSnap;
    return {
      ...data,
      id: docSnap.id ?? data?.id,
      squad: normalizeSummarySquad(data?.squad),
    };
  });

/** True when Supabase reports that the archive tables have not been created yet. */
export const isMissingSupabaseTableError = (error) => {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  return /could not find the table|relation .* does not exist/i.test(error.message || '');
};

/** Reject if `promise` does not settle within `ms` milliseconds. */
export const withSummaryTimeout = (promise, ms, message = 'Summary request timed out.') => {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

/**
 * Load an auction summary across RTDB (live/unarchived), Supabase (archive),
 * and Firestore (legacy archive).
 *
 * - Authenticated users check RTDB first, then Supabase, then Firestore.
 * - Unauthenticated users still check the public Supabase archive before
 *   asking to sign in as a guest.
 * - Network/permission errors are preserved so true fetch failures prompt a
 *   retry instead of falsely claiming the summary does not exist.
 */
export async function loadAuctionSummary({
  hasUser,
  readRtdb,
  readSupabase,
  readFirestore,
}) {
  let auction = null;
  let teams = [];
  const errors = [];

  if (hasUser && readRtdb) {
    try {
      const rtdbResult = await readRtdb();
      if (rtdbResult?.auction) auction = rtdbResult.auction;
      if (rtdbResult?.teams?.length > 0) teams = rtdbResult.teams;
      if (auction && teams.length > 0) {
        return { auction, teams, error: null, errorCause: null };
      }
    } catch (rtdbError) {
      errors.push(rtdbError);
    }
  }

  if (readSupabase) {
    try {
      const supabaseResult = await readSupabase();
      if (supabaseResult?.auction && !auction) auction = supabaseResult.auction;
      if (supabaseResult?.teams?.length > 0 && teams.length === 0) {
        teams = supabaseResult.teams;
      }
      if (supabaseResult?.teamsError && !isMissingSupabaseTableError(supabaseResult.teamsError)) {
        errors.push(supabaseResult.teamsError);
      }
      if (auction && teams.length > 0) {
        return { auction, teams, error: null, errorCause: null };
      }
    } catch (supabaseError) {
      if (!isMissingSupabaseTableError(supabaseError)) {
        errors.push(supabaseError);
      }
    }
  }

  if (hasUser && !auction && readFirestore) {
    try {
      const firestoreResult = await readFirestore();
      if (firestoreResult?.auction) auction = firestoreResult.auction;
      if (firestoreResult?.teams?.length > 0 && teams.length === 0) {
        teams = firestoreResult.teams;
      }
    } catch (firestoreError) {
      errors.push(firestoreError);
    }
  }

  if (auction) {
    return { auction, teams, error: null, errorCause: null };
  }

  if (!hasUser && errors.length === 0) {
    return {
      auction: null,
      teams: [],
      error: 'Sign in as a guest to view this auction summary.',
      errorCause: null,
    };
  }

  if (errors.length > 0) {
    return {
      auction: null,
      teams: [],
      error: 'Could not load the auction summary. Please try again.',
      errorCause: errors[errors.length - 1],
    };
  }

  return {
    auction: null,
    teams: [],
    error: 'Auction summary not found.',
    errorCause: null,
  };
}

