## Primum Bot

Telegram bot: majburiy kanal obuna, referral/ball tizimi, bonuslar, Primum/Premium va admin bilan yozish.

### Sozlash

1) Node.js 18+ o'rnating.
2) `npm i`
3) `.env` yarating:

```
BOT_TOKEN=xxxx
FORCE_CHANNEL=@your_channel
ADMIN_ID=123456789
WEBHOOK_DOMAIN=
PORT=3000
```

4) Ishga tushirish:
- Polling: `npm start`
- Webhook (Railway): `WEBHOOK_DOMAIN` ni to'ldiring, `npm start`

### Funktsiyalar
- /start: referral payload qo'llab-quvvatlanadi
- Kanalga azolik tekshiruvi (inline tugma orqali "Tekshirish")
- Menyu:
  - Bepul Primum olish: 45 ball → Primum beriladi
  - Mening hisobim: ball, takliflar soni, stars
  - Bonus olish: masalan 20 taklif → 15 Stars
  - Bizning xizmatlar: placeholder
  - Admin bilan bog'lanish: foydalanuvchi ↔ admin chat, media forwarding

### Ma'lumotlar bazasi
SQLite (better-sqlite3) `data.db` faylida. Jadval: `users`, `referrals`, `bonus_claims`.


