# Razorpay Payment Integration TODO
Status: [ ] In Progress | [ ] Backend | [ ] Frontend | [x] Planned

## Steps:

1. **[ ] Get Razorpay Keys** - Test Key ID & Secret from user
2. **[ ] Backend** 
   - [ ] `npm i razorpay`
   - [ ] server.js: Add /razorpay/create-order + /razorpay/verify-payment
3. **[ ] Frontend** 
   - [ ] wallet.html: Quick amounts + Razorpay button (replace UPI?)
   - [ ] Load Razorpay SDK
   - [ ] Success: backend verify → updateWallet()
4. **[ ] Test**
   - [ ] Test card: 41111... → success → balance updates
   - [ ] Failure handling
5. **[ ] Deploy** - Update to live keys

**Next**: User provide keys → execute steps 2-5.

