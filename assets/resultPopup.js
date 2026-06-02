/* Unified Result Popup Component for ZyroWin games */
(function () {
  const popupId = 'zyrowin-result-popup';
  const styleId = 'zyrowin-result-popup-style';

  function injectStyles() {
    if (document.getElementById(styleId)) return;
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      #${popupId} {
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%) scale(0.8);
        pointer-events: none;
        opacity: 0;
        z-index: 99999;
        transition: transform 0.35s ease, opacity 0.35s ease;
        width: min(92vw, 360px);
        max-width: 95vw;
      }
      #${popupId}.visible {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1);
      }
      #${popupId} .popup-shell {
        background: radial-gradient(circle at top, #2f1e00, #120a00 80%);
        border: 2px solid rgba(255, 215, 0, 0.85);
        border-radius: 18px;
        box-shadow: 0 8px 30px rgba(0,0,0,0.65), 0 0 20px rgba(255, 215, 0, 0.35);
        overflow: hidden;
        padding: 14px;
        color: white;
      }
      #${popupId} .popup-top {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      #${popupId} .gold-circle {
        width: 48px;
        height: 48px;
        background: linear-gradient(145deg, #ffdd6b, #f9ba12);
        border: 2px solid #ffeaa3;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 0 18px rgba(255,215,0,0.9);
        font-size: 1.5rem;
      }
      #${popupId} .popup-title {
        font-family: 'Cinzel', serif;
        font-size: 1.35rem;
        font-weight: 800;
        letter-spacing: 0.05em;
        margin: 0;
        text-shadow: 0 0 8px rgba(255,215,0,0.8);
      }
      #${popupId} .popup-sub {
        margin-top: 4px;
        color: #ffeb99;
        font-size: 0.95rem;
        font-weight: 600;
      }
      #${popupId} .tag-row {
        margin-top: 12px;
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      #${popupId} .tag {
        background: rgba(0,0,0,0.4);
        padding: 4px 8px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,0.25);
        color: #fff;
        font-size: 0.78rem;
        font-weight: 700;
      }
      #${popupId} .ticket {
        margin-top: 14px;
        background: linear-gradient(135deg, #fff 0%, #f5f5f5 100%);
        border: 2px dashed #c0a752;
        border-radius: 14px;
        padding: 10px 12px;
        color: #222;
      }
      #${popupId} .ticket-amount {
        font-size: 2rem;
        font-weight: 900;
        text-align: center;
        line-height: 1;
      }
      #${popupId} .ticket-note {
        margin-top: 4px;
        font-size: 0.85rem;
        text-align: center;
        color: #444;
        font-weight: 700;
      }
      #${popupId}.win .popup-shell {
        border-color: #ffd700;
        box-shadow: 0 0 24px rgba(255,215,0,0.9);
      }
      #${popupId}.lose .popup-shell {
        border-color: #ff4c4c;
        box-shadow: 0 0 20px rgba(255,80,80,0.7);
      }
      @keyframes globalShake { 0%,100% { transform: translateX(0); } 20%,60% {transform: translateX(-4px);} 40%,80% {transform: translateX(4px);} }
      .glass-card.result-shake { animation: globalShake 0.35s ease-in-out 2; }
    `;
    document.head.appendChild(style);
  }

  function formatAmount(amount, type) {
    const numer = Math.abs(Number(amount) || 0);
    const formatted = numer.toLocaleString();
    return type === 'win' ? `+₹${formatted}` : `-₹${formatted}`;
  }

  function normalizeResultTags(result) {
    if (Array.isArray(result)) {
      return result.filter(Boolean).map(item => String(item));
    }

    if (result && typeof result === 'object') {
      return Object.values(result).filter(Boolean).map(item => String(item));
    }

    return result ? [String(result)] : [];
  }

  function showResultPopup({ type, amount = 0, game = '', result = '' } = {}) {
    injectStyles();

    if (!['win', 'lose'].includes(type)) {
      type = 'lose';
    }

    const existing = document.getElementById(popupId);
    if (existing) existing.remove();

    const tags = normalizeResultTags(result);
    const absAmount = Math.abs(Number(amount) || 0);
    const isBigWin = type === 'win' && absAmount >= 100;

    const popup = document.createElement('div');
    popup.id = popupId;
    popup.className = `unified-result-popup ${type}`;
    popup.innerHTML = `
      <div class="popup-shell">
        <div class="popup-top">
          <div class="gold-circle">${type === 'win' ? '🎉' : '💔'}</div>
          <div>
            <div class="popup-title">${type === 'win' ? (isBigWin ? 'Big Win' : 'Congratulations') : 'You Lost'}</div>
            <div class="popup-sub">${type === 'win' ? (isBigWin ? 'Premium Bonus Ticket Added' : 'Bonus Ticket Unlocked') : 'Better Luck Next Round'}</div>
          </div>
        </div>
        <div class="tag-row">
          ${game ? `<span class="tag">${game.toUpperCase()}</span>` : ''}
          ${tags.map(tag => `<span class="tag">${tag}</span>`).join('')}
        </div>
        <div class="ticket">
          <div class="ticket-amount">${formatAmount(amount, type)}</div>
          <div class="ticket-note">${type === 'win' ? (isBigWin ? 'High payout credited' : 'Premium Win Bonus') : 'Loss penalty applied'}</div>
        </div>
      </div>
    `;

    // Append and reveal
    document.body.appendChild(popup);
    setTimeout(() => popup.classList.add('visible'), 20);

    // Sound + haptics + effects
    if (type === 'win') {
      if (typeof playSound === 'function') playSound('win');
      if (typeof vibrate === 'function') vibrate([80, 40, 80]);
    } else {
      if (typeof playSound === 'function') playSound('lose');
      if (typeof vibrate === 'function') vibrate([200]);
      const gameCard = document.querySelector('.glass-card');
      if (gameCard) {
        gameCard.classList.add('result-shake');
        setTimeout(() => gameCard.classList.remove('result-shake'), 500);
      }
    }

    // Counter animation
    const amtEl = popup.querySelector('.ticket-amount');
    const target = Number(amount) || 0;
    let start = 0;
    const dur = 1200;
    const sign = type === 'win' ? 1 : -1;
    const startTime = performance.now();

    function animate() {
      const now = performance.now();
      const t = Math.min(1, (now - startTime) / dur);
      const val = Math.round(target * t);
      amtEl.textContent = formatAmount(val, type);
      if (t < 1) requestAnimationFrame(animate);
      else amtEl.textContent = formatAmount(target, type);
    }
    requestAnimationFrame(animate);

    // Auto close
    setTimeout(() => {
      popup.classList.remove('visible');
      setTimeout(() => popup.remove(), 400);
    }, 3000);
  }

  window.showResultPopup = showResultPopup;
})();