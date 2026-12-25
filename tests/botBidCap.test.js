import test from 'node:test';
import assert from 'node:assert/strict';
import { getAiMaxPlayerBid } from '../src/lib/auctionRules.js';
import { transactBid } from '../src/lib/auctionTransactions.js';
import { evaluateBotBid } from '../src/lib/botEngine.js';

const baseLive = (currentBid) => ({
  status: 'bidding',
  playerId: 'player-1',
  currentBid,
  highBidderId: 'other',
  timerEndsAt: 100_000,
});

const bid = (currentBid, { isBot, budget = 100, maxValuation = 100, aiMaxBid } = {}) =>
  transactBid(baseLive(currentBid), {
    userId: isBot ? 'bot_MI' : 'human',
    userName: isBot ? 'MI Bot' : 'Human',
    teamId: isBot ? 'MI' : 'CSK',
    playerId: 'player-1',
    now: 1_000,
    timerMs: 10_000,
    budget,
    basePrice: 0.3,
    isBot,
    maxValuation,
    ...(aiMaxBid !== undefined ? { aiMaxBid } : {}),
  });

test('AI can bid to ₹6 Cr, then the transaction rejects a bid above the cap', () => {
  assert.equal(bid(5.75, { isBot: true }).currentBid, 6);
  assert.equal(bid(6, { isBot: true }), undefined);
  assert.equal(bid(5.75, { isBot: true, maxValuation: 5.99 }), undefined);
});

test('the AI strategy passes once the next increment exceeds ₹6 Cr', () => {
  const decision = evaluateBotBid({
    player: { id: 'player-1', basePrice: 1, set: 'Marquee Set 1', role: 'Batsman', country: 'IND' },
    currentBid: 6,
    highBidderId: 'human',
    botTeam: { userId: 'bot_MI', teamId: 'MI', budgetRemaining: 120, squad: [] },
    squadLimit: 25,
    overseasLimit: 8,
    initialBudget: 120,
  });
  assert.equal(decision, null);
});

test('the AI strategy remains competitive when the next bid is exactly ₹6 Cr', () => {
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const decision = evaluateBotBid({
      player: { id: 'player-1', basePrice: 2, set: 'Marquee Set 1', role: 'Batsman', country: 'IND' },
      currentBid: 5.75,
      highBidderId: 'human',
      botTeam: { userId: 'bot_MI', teamId: 'MI', budgetRemaining: 120, squad: [] },
      squadLimit: 25,
      overseasLimit: 8,
      initialBudget: 120,
    });
    assert.equal(decision?.nextBid, 6);
  } finally {
    Math.random = originalRandom;
  }
});

test('human bidding still follows the existing bid increment above ₹6 Cr', () => {
  assert.equal(bid(6).currentBid, 6.25);
});

test('getAiMaxPlayerBid returns mode-specific caps', () => {
  assert.equal(getAiMaxPlayerBid({ auctionType: 'mega' }), 6);
  assert.equal(getAiMaxPlayerBid({ auctionType: 'sprint11' }), 4.5);
  assert.equal(getAiMaxPlayerBid({ auctionType: 'sprint5' }), 4.7);
  assert.equal(getAiMaxPlayerBid({ squadLimit: 11, initialBudget: 90 }), 4.5);
  assert.equal(getAiMaxPlayerBid({ squadLimit: 5, initialBudget: 60 }), 4.7);
});

test('11-player 90 Cr auction caps AI bot bids at ₹4.5 Cr while humans are uncapped', () => {
  const aiMaxBid = getAiMaxPlayerBid({ auctionType: 'sprint11', squadLimit: 11, initialBudget: 90 });
  assert.equal(bid(4.3, { isBot: true, budget: 90, aiMaxBid }).currentBid, 4.5);
  assert.equal(bid(4.4, { isBot: true, budget: 90, aiMaxBid }), undefined);
  assert.equal(bid(4.5, { isBot: true, budget: 90, aiMaxBid }), undefined);
  assert.equal(bid(4.5, { isBot: false, budget: 90 }).currentBid, 4.7);

  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const allowed = evaluateBotBid({
      player: { id: 'player-1', basePrice: 2, set: 'Marquee Set 1', role: 'Batsman', country: 'IND' },
      currentBid: 4.3,
      highBidderId: 'human',
      botTeam: { userId: 'bot_MI', teamId: 'MI', budgetRemaining: 90, squad: [] },
      squadLimit: 11,
      overseasLimit: 4,
      initialBudget: 90,
      auctionType: 'sprint11',
    });
    assert.equal(allowed?.nextBid, 4.5);

    const blocked = evaluateBotBid({
      player: { id: 'player-1', basePrice: 2, set: 'Marquee Set 1', role: 'Batsman', country: 'IND' },
      currentBid: 4.4,
      highBidderId: 'human',
      botTeam: { userId: 'bot_MI', teamId: 'MI', budgetRemaining: 90, squad: [] },
      squadLimit: 11,
      overseasLimit: 4,
      initialBudget: 90,
      auctionType: 'sprint11',
    });
    assert.equal(blocked, null);
  } finally {
    Math.random = originalRandom;
  }
});

test('5-player 60 Cr auction caps AI bot bids at ₹4.7 Cr while humans are uncapped', () => {
  const aiMaxBid = getAiMaxPlayerBid({ auctionType: 'sprint5', squadLimit: 5, initialBudget: 60 });
  assert.equal(bid(4.5, { isBot: true, budget: 60, aiMaxBid }).currentBid, 4.7);
  assert.equal(bid(4.6, { isBot: true, budget: 60, aiMaxBid }), undefined);
  assert.equal(bid(4.7, { isBot: true, budget: 60, aiMaxBid }), undefined);
  assert.equal(bid(4.7, { isBot: false, budget: 60 }).currentBid, 4.9);

  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const allowed = evaluateBotBid({
      player: { id: 'player-1', basePrice: 2, set: 'Marquee Set 1', role: 'Batsman', country: 'IND' },
      currentBid: 4.5,
      highBidderId: 'human',
      botTeam: { userId: 'bot_MI', teamId: 'MI', budgetRemaining: 60, squad: [] },
      squadLimit: 5,
      overseasLimit: 2,
      initialBudget: 60,
      auctionType: 'sprint5',
    });
    assert.equal(allowed?.nextBid, 4.7);

    const blocked = evaluateBotBid({
      player: { id: 'player-1', basePrice: 2, set: 'Marquee Set 1', role: 'Batsman', country: 'IND' },
      currentBid: 4.6,
      highBidderId: 'human',
      botTeam: { userId: 'bot_MI', teamId: 'MI', budgetRemaining: 60, squad: [] },
      squadLimit: 5,
      overseasLimit: 2,
      initialBudget: 60,
      auctionType: 'sprint5',
    });
    assert.equal(blocked, null);
  } finally {
    Math.random = originalRandom;
  }
});
