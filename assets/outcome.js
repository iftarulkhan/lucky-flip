(function initZyroOutcome(globalScope) {
  function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function pickFrom(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function tierFromRoll(rand) {
    if (rand <= 60) return 'loss';
    if (rand <= 61) return 'jackpot';
    if (rand <= 66) return 'big';
    if (rand <= 76) return 'normal';
    if (rand <= 96) return 'small';
    return 'very_small';
  }

  function amountForTier(tier, bet, options) {
    const safeBet = Math.max(0, Number(bet) || 0);
    const fixedPool = Array.isArray(options.fixedPool) && options.fixedPool.length
      ? options.fixedPool
      : [0.5, 1, 2];

    let multiplier = 0;
    let amount = 0;

    if (tier === 'jackpot') {
      multiplier = randomInt(10, 50);
      amount = safeBet * multiplier;
    } else if (tier === 'big') {
      multiplier = randomInt(5, 10);
      amount = safeBet * multiplier;
    } else if (tier === 'normal') {
      multiplier = randomInt(2, 3);
      amount = safeBet * multiplier;
    } else if (tier === 'small') {
      multiplier = 1.5;
      amount = safeBet * multiplier;
    } else if (tier === 'very_small') {
      amount = Number(pickFrom(fixedPool)) || 0.5;
    }

    const rounded = Number(amount.toFixed(2));
    return {
      multiplier,
      amount: rounded
    };
  }

  function drawOutcome(config) {
    const options = config || {};
    const rand = randomInt(1, 100);
    const tier = tierFromRoll(rand);
    const payout = amountForTier(tier, options.bet, options);

    return {
      rand,
      tier,
      isWin: tier !== 'loss',
      isLoss: tier === 'loss',
      multiplier: payout.multiplier,
      winAmount: payout.amount,
      label: tier.replace('_', ' ').toUpperCase()
    };
  }

  globalScope.ZyroOutcome = {
    drawOutcome,
    tierFromRoll,
    amountForTier
  };
})(window);
