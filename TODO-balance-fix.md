# Balance Fix Progress

## Plan Steps:
- [x] Understand current code (admin.html doApprove uses FieldValue.increment - fails silently)
- [x] 1. Create TODO.md ✅
- [x] 2. Edit admin.html: Replace doApprove transaction with read-calculate-write logic ✅
- [ ] 3. Test: Approve payment → verify users/{userId}.balance increases
- [ ] 4. Confirm wallet.js listener syncs UI
- [ ] 5. Update TODO + attempt_completion

**Status:** Transaction fixed (manual increment). Test approval now.

**Next:** User - Submit deposit → Admin approve → Check Firestore users/{userId}.balance ↑ + UI sync.


