// ZyroWin Premium Slots - Local Driven

const ZYRO_SYMBOLS = [
  { id: 'cherry', icon: '🍒', weight: 30, multiplier: 3, html: '<span style="font-size:2.5rem;">🍒</span>' },
  { id: 'bell', icon: '🔔', weight: 25, multiplier: 5, html: '<span style="font-size:2.5rem;">🔔</span>' },
  { id: 'watermelon', icon: '🍉', weight: 20, multiplier: 8, html: '<span style="font-size:2.5rem;">🍉</span>' },
  { id: 'star', icon: '⭐', weight: 15, multiplier: 12, html: '<span style="font-size:2.5rem; text-shadow:0 0 10px gold;">⭐</span>' },
  { id: 'diamond', icon: '💎', weight: 8, multiplier: 25, html: '<span style="font-size:2.5rem; text-shadow:0 0 10px #00eaff;">💎</span>' },
  { id: 'seven', icon: '7️⃣', weight: 2, multiplier: 50, html: '<span style="font-size:2.5rem; text-shadow:0 0 15px #ff0033;">7️⃣</span>' }
];

const ZYRO_REELS = 3;
const ZYRO_ROWS = 3;

let zyroBet = 20;
let zyroWin = 0;
let isSpinning = false;

function getRandomSymbol() {
  const totalWeight = ZYRO_SYMBOLS.reduce((sum, sym) => sum + sym.weight, 0);
  let random = Math.random() * totalWeight;
  for (let i = 0; i < ZYRO_SYMBOLS.length; i++) {
    random -= ZYRO_SYMBOLS[i].weight;
    if (random <= 0) {
      return ZYRO_SYMBOLS[i];
    }
  }
  return ZYRO_SYMBOLS[0];
}

function zyroRenderReels(symbolMatrix, winMatrix = null) {
  const reelsDiv = document.getElementById('zyro-reels');
  reelsDiv.innerHTML = '';
  for (let r = 0; r < ZYRO_REELS; ++r) {
    const reelDiv = document.createElement('div');
    reelDiv.className = 'zyro-reel';
    for (let row = 0; row < ZYRO_ROWS; ++row) {
      const symbolObj = symbolMatrix[r][row];
      const rowDiv = document.createElement('div');
      rowDiv.className = 'zyro-symbol-row';
      const symDiv = document.createElement('div');
      symDiv.className = 'zyro-symbol';
      symDiv.setAttribute('data-symbol', symbolObj.id);
      symDiv.innerHTML = symbolObj.html;
      if (winMatrix && winMatrix[r] && winMatrix[r][row]) {
        symDiv.classList.add('win');
      }
      rowDiv.appendChild(symDiv);
      reelDiv.appendChild(rowDiv);
    }
    reelsDiv.appendChild(reelDiv);
  }
}

function zyroUpdateUI() {
  document.getElementById('zyro-bet').textContent = zyroBet;
  document.getElementById('zyro-win').textContent = zyroWin;
}

function playButtonSound() { if (window.playSound) window.playSound('click'); }
function playSpinSound() { if (window.playSound) window.playSound('spin'); }
function stopSpinSound() { if (window.stopSound) window.stopSound('spin'); }
function playWinSound() { if (window.playSound) window.playSound('win'); }
function playLoseSound() { if (window.playSound) window.playSound('lose'); }

async function spin() {
  if (isSpinning) return;
  playButtonSound();

  if (typeof window.getWallet !== 'function' || typeof window.gameBet !== 'function') {
    alert("Wallet not loaded properly. Please refresh.");
    return;
  }

  const wallet = window.getWallet();
  if (wallet.balance < zyroBet) {
    alert("Insufficient balance!");
    return;
  }

  isSpinning = true;
  document.getElementById('zyro-spin').disabled = true;
  zyroWin = 0;
  zyroUpdateUI();

  const betResult = await window.gameBet('zyrowin-slots', zyroBet);
  if (!betResult) {
    alert('Could not place bet. Please try again.');
    isSpinning = false;
    document.getElementById('zyro-spin').disabled = false;
    return;
  }

  playSpinSound();

  // Start animation
  const reelsDiv = document.getElementById('zyro-reels');
  const reelEls = Array.from(reelsDiv.children);
  
  reelEls.forEach((reel, i) => {
    reel.classList.add('spinning');
  });

  // Generate matrix
  const matrix = Array.from({length: ZYRO_REELS}, () => 
    Array.from({length: ZYRO_ROWS}, () => getRandomSymbol())
  );

  // Stop reels one by one
  reelEls.forEach((reel, i) => {
    setTimeout(() => {
      reel.classList.remove('spinning');
      
      // Update just this reel to show final symbols
      for (let row = 0; row < ZYRO_ROWS; ++row) {
        const rowEl = reel.children[row];
        const symEl = rowEl.children[0];
        const symbolObj = matrix[i][row];
        symEl.setAttribute('data-symbol', symbolObj.id);
        symEl.innerHTML = symbolObj.html;
      }

      if (i === ZYRO_REELS - 1) {
        setTimeout(() => {
          stopSpinSound();
          calculateWin(matrix);
        }, 300);
      }
    }, 1000 + i * 500); // Stop each reel 0.5s after the previous
  });
}

async function calculateWin(matrix) {
  // Check center row (row index 1)
  const sym1 = matrix[0][1];
  const sym2 = matrix[1][1];
  const sym3 = matrix[2][1];

  let winAmount = 0;
  let winMatrix = Array.from({length: ZYRO_REELS}, () => [0,0,0]);
  let isWin = false;

  if (sym1.id === sym2.id && sym2.id === sym3.id) {
    // 3 same
    winAmount = zyroBet * sym1.multiplier;
    winMatrix[0][1] = 1;
    winMatrix[1][1] = 1;
    winMatrix[2][1] = 1;
    isWin = true;
  } else if (sym1.id === sym2.id) {
    // 2 same
    winAmount = zyroBet * 2;
    winMatrix[0][1] = 1;
    winMatrix[1][1] = 1;
    isWin = true;
  }

  zyroWin = winAmount;
  zyroUpdateUI();

  if (isWin) {
    zyroRenderReels(matrix, winMatrix);
    if (winAmount > 0) await window.gameWin('zyrowin-slots', winAmount);
    playWinSound();
    if (typeof showResultPopup === 'function') {
      showResultPopup({ type: 'win', amount: winAmount, game: 'slots', result: 'WIN' });
    }
  } else {
    playLoseSound();
    if (typeof showResultPopup === 'function') {
      showResultPopup({ type: 'lose', amount: zyroBet, game: 'slots', result: 'LOSE' });
    }
  }

  isSpinning = false;
  document.getElementById('zyro-spin').disabled = false;
}

function zyroInitParticles() {
  const container = document.querySelector('.zyro-particles');
  if(!container) return;
  for (let i = 0; i < 32; ++i) {
    const p = document.createElement('div');
    p.style.position = 'absolute';
    p.style.left = Math.random()*100+'%';
    p.style.top = Math.random()*100+'%';
    p.style.width = p.style.height = (8+Math.random()*16)+'px';
    p.style.borderRadius = '50%';
    p.style.background = Math.random()<0.5 ? '#ffd70088' : '#ff003388';
    p.style.filter = 'blur(1.5px)';
    p.style.opacity = 0.5+Math.random()*0.5;
    p.style.zIndex = 0;
    p.animate([
      {transform:`translateY(0px)`},
      {transform:`translateY(${Math.random()<0.5?'-':'+'}${40+Math.random()*60}px)`}
    ], {
      duration: 4000+Math.random()*4000,
      direction: 'alternate',
      iterations: Infinity,
      easing: 'ease-in-out',
      delay: Math.random()*2000
    });
    container.appendChild(p);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  // Init Wallet if new user (done via loadWallet usually or fetchBalance in main page, wallet.js handles it)
  if (typeof window.loadWallet === 'function') {
    window.loadWallet();
  } else if (typeof window.initWallet === 'function') {
    window.initWallet(100); // Give 100 free if completely new
  }

  zyroInitParticles();
  
  // Initial random matrix
  const matrix = Array.from({length: ZYRO_REELS}, () => 
    Array.from({length: ZYRO_ROWS}, () => getRandomSymbol())
  );
  zyroRenderReels(matrix);
  zyroUpdateUI();

  // Attach event to SPIN button
  const spinBtn = document.getElementById('zyro-spin');
  if (spinBtn) {
    spinBtn.onclick = spin;
  }

  document.getElementById('zyro-bet-plus').onclick = () => {
    if (isSpinning) return;
    playButtonSound();
    zyroBet = Math.min(zyroBet+10, 500);
    zyroUpdateUI();
  };
  
  document.getElementById('zyro-bet-minus').onclick = () => {
    if (isSpinning) return;
    playButtonSound();
    zyroBet = Math.max(zyroBet-10, 10);
    zyroUpdateUI();
  };
  
  document.getElementById('zyro-maxbet').onclick = () => {
    if (isSpinning) return;
    playButtonSound();
    if (typeof window.getWallet === 'function') {
      const bal = window.getWallet().balance;
      zyroBet = Math.min(Math.floor(bal / 10) * 10, 500);
      if(zyroBet < 10) zyroBet = 10;
    } else {
      zyroBet = 500;
    }
    zyroUpdateUI();
  };
});
