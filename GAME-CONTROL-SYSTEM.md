# Game Control System - Documentation

## Overview
The Color Patti Slots game now has a comprehensive control system that allows administrators to adjust game probabilities, payouts, and features in real-time.

## Settings Storage
All settings are stored in localStorage with the key: **`zyrowin_game_settings`**

## Default Settings

```javascript
{
    winRate: 35,                          // 35% chance to win per spin
    jackpotEnabled: true,                 // Jackpot feature is active
    jackpotChance: 1,                     // 1% chance of jackpot on winning spin
    freeSpinEnabled: true,                // Free spin feature is active
    freeSpinTrigger: 3,                   // 3+ ⭐ symbols trigger free spins
    freeSpinCount: 10,                    // 10 free spins awarded
    maxMultiplier: 1000,                  // Maximum 1000x payout
    smallWinRange: [1, 5],                // Small wins: 1-5x (70% of wins)
    mediumWinRange: [5, 20],              // Medium wins: 5-20x (25% of wins)
    bigWinRange: [20, 1000]               // Big wins: 20-1000x (5% of wins)
}
```

## Win Probability Distribution

When a win occurs, the system distributes payouts as follows:

- **Small Win (70%)**: 1x - 5x multiplier
- **Medium Win (25%)**: 5x - 20x multiplier  
- **Big Win (5%)**: 20x - 1000x multiplier (or custom max)
- **Jackpot (0.1%-1%)**: Maximum multiplier (1000x or custom max)

### Example Flow

1. Player spins with ₹20 bet
2. Random number 0-100 is generated
3. If number > 35 (65% chance) → LOSS
4. If number ≤ 35 (35% chance) → WIN
5. If WIN:
   - Check jackpot (1% chance): Award max multiplier
   - Otherwise, randomly select tier:
     - 70% → Small win (random 1-5x)
     - 25% → Medium win (random 5-20x)
     - 5% → Big win (random 20-1000x)
6. Calculate payout: Bet × Multiplier × FreeSpinMultiplier(2x if active)

## Admin Panel Features

### Accessing Settings
1. Open `admin-settings.html` in browser
2. Adjust any setting
3. Click "Save Changes"
4. Changes apply immediately to next spin

### Available Controls

#### Win Probability
- **Win Rate (0-100%)**: Default 35%
  - Chance to win on any spin
  - Higher = more player wins

#### Jackpot Settings
- **Enable/Disable**: Toggle jackpot feature
- **Chance (0-10%)**: Default 1%
  - Probability of jackpot when winning
- **Max Multiplier**: Default 1000x
  - Maximum payout amount

#### Free Spins
- **Enable/Disable**: Toggle free spin feature
- **Trigger Count**: Default 3
  - Number of ⭐ symbols needed
- **Award Count**: Default 10
  - Spins given when triggered
  - Always has 2x payout multiplier

#### Multiplier Ranges
Customize what players win for each tier:
- **Small Wins (70%)**: Adjust min/max range
- **Medium Wins (25%)**: Adjust min/max range
- **Big Wins (5%)**: Adjust min/max range

## API Reference

### Functions Available in JavaScript Console

```javascript
// Load current settings
loadGameSettings()

// Update a single setting
updateGameSetting('winRate', 50)  // Changes win rate to 50%

// Get current outcome calculation
calculateOutcome()  
// Returns: { isWin: true/false, multiplier: number, isJackpot: boolean }

// Reset all to defaults
resetGameSettings()

// Access settings object
gameSettings  // Current settings
```

## Integration with Games

Settings are automatically loaded when:
1. Color Patti Slots game initializes
2. Admin panel opens
3. Manual localStorage access

All games check settings before each spin using the `calculateOutcome()` function.

## Example Configurations

### High Win Rate (Player Friendly)
```javascript
winRate: 60              // 60% win chance
jackpotChance: 2        // 2% jackpot chance
smallWinRange: [2, 8]   // Bigger small wins
```

### Low Win Rate (House Favorable)
```javascript
winRate: 20             // 20% win chance
jackpotChance: 0.5      // 0.5% jackpot chance
smallWinRange: [0.5, 2] // Smaller payouts
```

### Balanced (Default)
```javascript
winRate: 35             // Balanced
jackpotChance: 1        // Standard jackpot
smallWinRange: [1, 5]   // Fair payouts
```

## Monitoring & Analytics

To track game performance:
```javascript
// Check game statistics in localStorage
JSON.parse(localStorage.getItem('zyrowin_state'))

// Returns player stats:
{
    totalWins: 45,
    totalLosses: 120,
    gamesPlayed: 165,
    winStreak: 3,
    balance: 5000
}
```

## Best Practices

1. **Test Before Deployment**: Always test new settings in a dev environment
2. **Monitor Player Behavior**: Watch win/loss ratio and player feedback
3. **Gradual Changes**: Make small adjustments rather than drastic changes
4. **Documentation**: Keep notes of setting changes and their effects
5. **Backup**: Export settings before making large changes
6. **Compliance**: Ensure settings comply with local gambling regulations

## Troubleshooting

### Settings Not Saving
- Check browser localStorage is enabled
- Check browser console for errors
- Clear cache and try again

### Settings Not Applying
- Refresh the game page
- Close and reopen the game
- Check admin panel shows correct values

### Unexpected Win Rates
- Verify `winRate` value (should be 0-100)
- Check if free spins are affecting calculations
- Review console logs for outcome calculations

## Security Notes

⚠️ **Important**: This settings panel should be:
- Protected by admin authentication in production
- Not accessible from public player interface
- All changes should be logged for compliance
- Settings should be validated on server-side

## Contact & Support

For issues or questions about the game control system, refer to main documentation or contact the development team.
