require('dotenv').config();
const { Telegraf, Markup, session } = require('telegraf');
const express = require('express');
const {
  upsertUser,
  getUser,
  setUserInviter,
  markJoinedChannel,
  setPremium,
  addStars,
  insertReferralIfNotExists,
  markReferralCounted,
  getReferral,
  getUserPoints,
  getInvitedUsersCount,
  hasClaimedBonus,
  claimBonus,
} = require('./lib/db');

const BOT_TOKEN = process.env.BOT_TOKEN;
const FORCE_CHANNEL = process.env.FORCE_CHANNEL; // e.g. @your_channel or -100... id
const ADMIN_ID = Number(process.env.ADMIN_ID || 0);
const WEBHOOK_DOMAIN = process.env.WEBHOOK_DOMAIN;
const PORT = Number(process.env.PORT || 3000);

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN is required');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);
bot.use(session());

// Global error catcher
bot.catch((err, ctx) => {
  console.error('Bot error on update', ctx.update?.update_id, err);
});

// Utilities
const makeMainMenu = () =>
  Markup.keyboard([
    ['🎁 Bepul Primum olish', '📊 Mening hisobim'],
    ['🎯 Bonus olish', '🛍 Bizning xizmatlar'],
    ['👨‍💼 Admin bilan bog‘lanish'],
  ])
    .resize();

const joinCheckKeyboard = (inviteLink) =>
  Markup.inlineKeyboard([
    [Markup.button.url('➕ Kanalga qo‘shilish', inviteLink)],
    [Markup.button.callback('🔄 Tekshirish', 'check_sub')],
  ]);

const formatUser = (u) => `@${u.username || 'no_username'} | ${u.first_name || ''} ${u.last_name || ''}`.trim();

function parseForceChannel() {
  if (!FORCE_CHANNEL) return null;
  if (/^-100\d+$/i.test(FORCE_CHANNEL)) return Number(FORCE_CHANNEL);
  return FORCE_CHANNEL; // @username
}

async function buildInviteLink(ctx) {
  const fc = parseForceChannel();
  if (!fc) return '';
  // Default fallback link for public @username
  let inviteLink = typeof fc === 'string' ? `https://t.me/${fc.replace('@', '')}` : '';
  try {
    const chat = await ctx.telegram.getChat(fc);
    inviteLink = chat.invite_link || (chat.username ? `https://t.me/${chat.username}` : inviteLink);
    if (!chat.invite_link) {
      try { inviteLink = await ctx.telegram.exportChatInviteLink(chat.id); } catch {}
    }
  } catch {}
  return inviteLink || 'https://t.me/';
}

async function checkAndRewardPremium(ctx, userId) {
  try {
    const user = getUser.get(userId);
    const points = getUserPoints.get(userId).points;
    if (points >= 45 && !user.is_premium) {
      setPremium.run(userId);
      // notify user
      try {
        await ctx.telegram.sendMessage(userId, '🌟 Tabriklaymiz! Siz 45 ball to‘pladingiz va bepul Primum berildi.');
      } catch {}
      // notify admin
      if (ADMIN_ID) {
        try {
          await ctx.telegram.sendMessage(
            ADMIN_ID,
            `🔔 45+ ball! Foydalanuvchi Primum oldi:\nID: ${userId}\nProfil: ${formatUser(user)}`
          );
        } catch {}
      }
    }
  } catch {}
}

// Middleware: if user already joined and has uncounted referral → count it
async function ensureReferralCounted(ctx) {
  try {
    const ref = getReferral.get(ctx.from.id);
    if (ref && !ref.counted && (await isMember(ctx))) {
      markReferralCounted.run(ctx.from.id);
      await checkAndRewardPremium(ctx, ref.inviter_id);
    }
  } catch {}
}

async function isBotAdminInChannel(ctx) {
  try {
    const fc = parseForceChannel();
    if (!fc) return false;
    const me = ctx.botInfo || (await ctx.telegram.getMe());
    const member = await ctx.telegram.getChatMember(fc, me.id);
    return ['administrator', 'creator'].includes(member.status);
  } catch {
    return false;
  }
}

bot.command('debug_sub', async (ctx) => {
  const fc = parseForceChannel();
  const user = getUser.get(ctx.from.id);
  let adminOk = false;
  let status = 'unknown';
  try { adminOk = await isBotAdminInChannel(ctx); } catch {}
  try {
    if (fc) {
      const m = await ctx.telegram.getChatMember(fc, ctx.from.id);
      status = m.status || 'no-status';
    }
  } catch (e) {
    status = `error: ${e.description || e.message}`;
  }
  await ctx.reply(
    `FC: ${String(fc)}\nBot admin: ${adminOk}\nYour status: ${status}\nDB joined_channel: ${user?.joined_channel ? 1 : 0}`
  );
});

async function isMember(ctx) {
  try {
    const fc = parseForceChannel();
    if (!fc) return true;
    // DB cache: if already joined, skip API
    try {
      const u = getUser.get(ctx.from.id);
      if (u && u.joined_channel) return true;
    } catch {}
    const member = await ctx.telegram.getChatMember(fc, ctx.from.id);
    const status = member.status;
    const ok = ['creator', 'administrator', 'member'].includes(status);
    if (ok) {
      try { markJoinedChannel.run(ctx.from.id); } catch {}
    }
    return ok;
  } catch (e) {
    return false;
  }
}

async function ensureUser(ctx) {
  const { id, username, first_name, last_name } = ctx.from;
  upsertUser.run({ id, username, first_name, last_name });
  return getUser.get(id);
}

// Start with referral support
bot.start(async (ctx) => {
  const user = await ensureUser(ctx);

  // Referral handling
  const args = (ctx.message.text || '').split(' ');
  const payload = args.length > 1 ? args[1] : null;
  if (payload) {
    const inviterId = Number(payload);
    if (inviterId && inviterId !== ctx.from.id) {
      try {
        setUserInviter.run(inviterId, ctx.from.id);
        insertReferralIfNotExists.run(ctx.from.id, inviterId);
      } catch (_) {}
    }
  }

  // Force-join flow
  if (!(await isMember(ctx))) {
    const inviteLink = await buildInviteLink(ctx);
    const adminOk = await isBotAdminInChannel(ctx);
    const adminHint = adminOk ? '' : '\n\n⚠️ Bot kanalga admin qilinmagan: iltimos botni kanalga admin qiling, aks holda tekshiruv ishlamaydi.';
    await ctx.reply(
      `👋 Assalomu alaykum, ${ctx.from.first_name || 'do‘st'}!\n\nDavom etish uchun avval kanalimizga azo bo‘ling. Aʼzo bo‘lgach, "🔄 Tekshirish" tugmasini bosing.${adminHint}`,
      joinCheckKeyboard(inviteLink)
    );
    return;
  }

  markJoinedChannel.run(ctx.from.id);

  await ctx.reply(
    '🎉 Xush kelibsiz! Quyidagi menyudan tanlang:',
    makeMainMenu()
  );

  // If user already had a referral and is member, count it now
  try {
    const ref = getReferral.get(ctx.from.id);
    if (ref && !ref.counted) {
      markReferralCounted.run(ctx.from.id);
      await checkAndRewardPremium(ctx, ref.inviter_id);
    }
  } catch {}
});

bot.action('check_sub', async (ctx) => {
  try { await ctx.answerCbQuery(); } catch {}
  if (await isMember(ctx)) {
    markJoinedChannel.run(ctx.from.id);
    const ref = getReferral.get(ctx.from.id);
    if (ref && !ref.counted) {
      try { markReferralCounted.run(ctx.from.id); } catch {}
    }
    await ctx.editMessageText('✅ Aʼzolik tasdiqlandi! Endi menyudan foydalanishingiz mumkin.');
    await ctx.reply('📍 Asosiy menyu:', makeMainMenu());
    // Check inviter premium after counting
    if (ref) {
      await checkAndRewardPremium(ctx, ref.inviter_id);
    }
  } else {
    await ctx.answerCbQuery('⛔ Hali azo emassiz', { show_alert: true });
  }
});

// /check command does the same as pressing the inline button
bot.command('check', async (ctx) => {
  if (await isMember(ctx)) {
    markJoinedChannel.run(ctx.from.id);
    const ref = getReferral.get(ctx.from.id);
    if (ref && !ref.counted) {
      try { markReferralCounted.run(ctx.from.id); } catch {}
      await checkAndRewardPremium(ctx, ref.inviter_id);
    }
    await ctx.reply('✅ Aʼzolik tasdiqlandi!');
    await ctx.reply('📍 Asosiy menyu:', makeMainMenu());
  } else {
    const link = await buildInviteLink(ctx);
    await ctx.reply('⛔ Hali azo emassiz. Avval kanalga qo‘shiling:', joinCheckKeyboard(link));
  }
});

// Guard: enforce channel subscription on all interactions (except /start and check_sub)
bot.use(async (ctx, next) => {
  const isStart = ctx.updateType === 'message' && ctx.message.text && ctx.message.text.startsWith('/start');
  const isCheckCb = ctx.updateType === 'callback_query' && ctx.callbackQuery.data === 'check_sub';
  if (isStart || isCheckCb) return next();
  if (FORCE_CHANNEL && ctx.from && !(await isMember(ctx))) {
    const link = await buildInviteLink(ctx);
    const adminOk = await isBotAdminInChannel(ctx);
    const extra = adminOk ? '' : '\n\n⚠️ Bot kanalga admin qilinmagan bo‘lishi mumkin.';
    await ctx.reply('🔔 Davom etish uchun avval kanalga azo bo‘ling, so‘ng "🔄 Tekshirish" tugmasini bosing.' + extra, joinCheckKeyboard(link));
    return;
  }
  return next();
});

// Menus helpers (support both emoji and plain labels)
function hearsAny(triggers, handler) {
  triggers.forEach((t) => bot.hears(t, handler));
}

hearsAny(['🎁 Bepul Primum olish', 'Bepul Primum olish'], async (ctx) => {
  const points = getUserPoints.get(ctx.from.id).points;
  const need = Math.max(0, 45 - points);
  const link = await buildInviteLink(ctx);
  await ctx.reply(
    `🎁 Bepul Primum olish\n\n— Shart: 45 ta foydalanuvchini taklif qiling\n— Holat: ${points}/45 ball \u{27A1} Qolgan: ${need}\n\n📨 Taklif havolangiz:\nhttps://t.me/${ctx.botInfo.username}?start=${ctx.from.id}\n\n✅ Do‘stlaringiz botni "/start" qilib, kanalga a’zo bo‘lgach ball hisoblanadi.`,
    Markup.inlineKeyboard([[Markup.button.callback('🔄 Tekshirish', 'check_sub')],[Markup.button.url('➕ Kanal', link)]])
  );
  await checkAndRewardPremium(ctx, ctx.from.id);
});

hearsAny(['📊 Mening hisobim', 'Mening hisobim'], async (ctx) => {
  const user = getUser.get(ctx.from.id);
  const points = getUserPoints.get(ctx.from.id).points;
  const invited = getInvitedUsersCount.get(ctx.from.id).total;
  await ctx.reply(
    `📊 Hisobingiz\n\n⭐ Primum: ${user.is_premium ? 'Ha' : 'Yo‘q'}\n🏅 Ballar: ${points}\n👥 Taklif qilinganlar: ${invited}\n✨ Stars: ${user.stars}`
  );
});

// Bonuslar
const BONUSES = [
  { key: 'stars_15_for_20', required: 20, rewardStars: 15, title: '🎯 20 ta taklif = 15 ✨ Stars' },
  // Add more bonuses here as needed
];

hearsAny(['🎯 Bonus olish', 'Bonus olish'], async (ctx) => {
  const buttons = BONUSES.map((b) => [Markup.button.callback(b.title, `claim_${b.key}`)]);
  if (buttons.length === 0) {
    await ctx.reply('Hozircha bonuslar yo‘q.');
    return;
  }
  await ctx.reply('🎯 Bonuslar ro‘yxati:', Markup.inlineKeyboard(buttons));
});

bot.action(/claim_.+/, async (ctx) => {
  try { await ctx.answerCbQuery(); } catch {}
  const key = ctx.callbackQuery.data.replace('claim_', '');
  const bonus = BONUSES.find((b) => b.key === key);
  if (!bonus) return;
  if (hasClaimedBonus.get(ctx.from.id, key)) {
    await ctx.answerCbQuery('Bu bonus avval olingan', { show_alert: true });
    return;
  }
  const points = getUserPoints.get(ctx.from.id).points;
  if (points < bonus.required) {
    await ctx.answerCbQuery(`Kamida ${bonus.required} ta taklif kerak`, { show_alert: true });
    return;
  }
  addStars.run(bonus.rewardStars, ctx.from.id);
  try { claimBonus.run(ctx.from.id, key); } catch {}
  await ctx.editMessageText(`🎉 Tabriklaymiz! Siz ${bonus.rewardStars} ✨ Stars oldingiz.`);
});

// Xizmatlar
hearsAny(['🛍 Bizning xizmatlar', 'Bizning xizmatlar'], async (ctx) => {
  await ctx.reply(
    '🛍 Bizning xizmatlar\n\n— 🌟 Primum sotib olish (tez orada)\n— ✨ Stars sotib olish (tez orada)'
  );
});

// Admin bilan aloqa
hearsAny(['👨‍💼 Admin bilan bog‘lanish', 'Admin bilan bog‘lanish'], async (ctx) => {
  if (!ADMIN_ID) {
    await ctx.reply('⚠️ Admin sozlanmagan.');
    return;
  }
  await ctx.reply('✍️ Savolingizni yozing. Xabarlaringiz adminga yuboriladi.\n\n❌ Bekor qilish: /cancel');
  ctx.session = ctx.session || {};
  ctx.session.toAdmin = true;
});

bot.command('cancel', async (ctx) => {
  if (ctx.session) ctx.session.toAdmin = false;
  await ctx.reply('❌ Bekor qilindi.', makeMainMenu());
});

bot.on('message', async (ctx, next) => {
  if (ctx.session && ctx.session.toAdmin && ADMIN_ID) {
    const u = ctx.from;
    await ctx.telegram.copyMessage(ADMIN_ID, ctx.chat.id, ctx.message.message_id);
    const kb = Markup.inlineKeyboard([[Markup.button.callback('Javob yozish', `reply_${u.id}`)]]);
    await ctx.telegram.sendMessage(ADMIN_ID, `👤 Yangi xabar keldi\nID: ${u.id}\nProfil: ${formatUser(u)}`, kb);
    await ctx.reply('📩 Xabaringiz adminga yuborildi.');
    ctx.session.toAdmin = false;
    return;
  }
  return next();
});

bot.action(/reply_\d+/, async (ctx) => {
  try { await ctx.answerCbQuery(); } catch {}
  if (ctx.from.id !== ADMIN_ID) return;
  const userId = Number(ctx.callbackQuery.data.replace('reply_', ''));
  ctx.session = ctx.session || {};
  ctx.session.replyTo = userId;
  await ctx.reply(`Foydalanuvchiga javob yozish rejimi. Bekor qilish: /cancel`);
});

bot.on('message', async (ctx) => {
  if (ctx.from.id === ADMIN_ID && ctx.session && ctx.session.replyTo) {
    const to = ctx.session.replyTo;
    await ctx.telegram.copyMessage(to, ctx.chat.id, ctx.message.message_id);
    await ctx.reply('✅ Yuborildi.');
    ctx.session.replyTo = null;
  }
});

// Referral counting when user actually joins channel
bot.on('chat_member', async (ctx) => {
  try {
    const cm = ctx.update.chat_member;
    const fc = parseForceChannel();
    if (!fc) return;
    if (typeof fc === 'string') {
      if (cm.chat.username !== fc.replace('@', '')) return;
    } else {
      if (cm.chat.id !== fc) return;
    }
    const status = cm.new_chat_member?.status;
    if (['member', 'administrator', 'creator'].includes(status)) {
      // Mark joined
      markJoinedChannel.run(cm.from.id);
      // Count referral once joined
      const ref = getReferral.get(cm.from.id);
      if (ref && !ref.counted) {
        markReferralCounted.run(cm.from.id);
        await checkAndRewardPremium(ctx, ref.inviter_id);
      }
    }
  } catch {}
});

// Polling or Webhook
async function launch() {
  if (WEBHOOK_DOMAIN) {
    const app = express();
    app.get('/', (_, res) => res.send('OK'));
    app.use(express.json());
    const secretPath = `/telegraf/${bot.secretPathComponent()}`;
    app.use(bot.webhookCallback(secretPath));
    await bot.telegram.setWebhook(`${WEBHOOK_DOMAIN}${secretPath}`);
    app.listen(PORT, () => console.log('Bot webhook listening on', PORT));
  } else {
    await bot.launch();
    console.log('Bot launched with long polling');
  }
}

launch();

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));


