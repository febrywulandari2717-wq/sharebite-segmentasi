# Kunci JWT
Buat kunci dengan: `node scripts/generate-keys.js` (dari folder root sharebite).
- `jwt_private.pem` : RAHASIA, hanya dipakai Donation Service (menerbitkan token). Jangan di-commit.
- `jwt_public.pem`  : dipakai ketiga service untuk memverifikasi token.
