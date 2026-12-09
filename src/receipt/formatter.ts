import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from "discord.js";
import { ReceiptSession, LineItem, UserTotal, SplitEntry } from "./types.js";
import { DisplayNameResolver } from "../utils/discord.js";
import { formatOriginalCurrency } from "./currency.js";

const INDENT = "\u2800"; // U+2800 braille blank — not stripped by Discord on first line
const FIELD_LIMIT = 1024;

// Splits lines across multiple fields on the same embed to stay within Discord's limit.
function addChunkedFields(embed: EmbedBuilder, name: string, lines: string[]): void {
  let chunk: string[] = [];
  let chunkLen = 0;
  let first = true;

  const flush = () => {
    if (chunk.length === 0) return;
    embed.addFields({
      name: first ? name : `${name} (cont.)`,
      value: chunk.join("\n"),
      inline: false,
    });
    first = false;
    chunk = [];
    chunkLen = 0;
  };

  for (const line of lines) {
    const lineLen = line.length + 1;
    if (chunkLen + lineLen > FIELD_LIMIT) flush();
    chunk.push(line);
    chunkLen += lineLen;
  }
  flush();
}

function buildSplitMap(splits: SplitEntry[]): Map<number, SplitEntry[]> {
  const splitMap = new Map<number, SplitEntry[]>();
  for (const s of splits) {
    if (!splitMap.has(s.lineItemIndex)) splitMap.set(s.lineItemIndex, []);
    splitMap.get(s.lineItemIndex)!.push(s);
  }
  return splitMap;
}

export function buildVenmoUrl(handle: string, amount: number, note: string): string {
  const params = new URLSearchParams();
  params.set("txn", "pay");
  params.set("amount", amount.toFixed(2));
  params.set("note", note);
  return `https://venmo.com/${encodeURIComponent(handle)}?${params.toString()}`;
}

function shouldShowVenmoButton(
  session: ReceiptSession,
  userId: string,
  grandTotal: number,
  paid: boolean,
  primaryVenmoHandle: string | null,
): boolean {
  if (!primaryVenmoHandle) return false;
  if (userId === session.primaryUserId) return false;
  if (grandTotal <= 0) return false;
  if (paid) return false;
  return true;
}

export function buildUserVenmoButton(
  session: ReceiptSession,
  ut: UserTotal,
  paid: boolean,
  primaryVenmoHandle: string | null,
  displayName: DisplayNameResolver,
): ButtonBuilder | null {
  if (!primaryVenmoHandle) return null;
  if (!shouldShowVenmoButton(session, ut.userId, ut.grandTotal, paid, primaryVenmoHandle)) {
    return null;
  }
  const label = `Pay ${displayName(session.primaryUserId)} $${ut.grandTotal.toFixed(2)}`;
  const url = buildVenmoUrl(primaryVenmoHandle, ut.grandTotal, session.restaurantName);
  return new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
}

export function buildVenmoPayNote(
  session: ReceiptSession,
  ut: UserTotal,
  paid: boolean,
  primaryVenmoHandle: string | null,
  displayName: DisplayNameResolver,
): string | null {
  if (!primaryVenmoHandle) return null;
  if (!shouldShowVenmoButton(session, ut.userId, ut.grandTotal, paid, primaryVenmoHandle)) {
    return null;
  }
  const url = buildVenmoUrl(primaryVenmoHandle, ut.grandTotal, session.restaurantName);
  return `💸 Pay ${displayName(session.primaryUserId)} $${ut.grandTotal.toFixed(2)} via Venmo: ${url}`;
}

export function buildVenmoButton(
  handle: string,
  amount: number,
  note: string,
  label: string,
): ButtonBuilder {
  const url = buildVenmoUrl(handle, amount, note);
  return new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
}

export function chunkButtonRows(buttons: ButtonBuilder[]): ActionRowBuilder<ButtonBuilder>[] {
  const capped = buttons.slice(0, 25);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < capped.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(capped.slice(i, i + 5)));
  }
  return rows;
}

export function buildSummaryVenmoComponents(
  session: ReceiptSession,
  userTotals: UserTotal[],
  payments: { userId: string; paid: boolean }[],
  primaryVenmoHandle: string | null,
  displayName: DisplayNameResolver,
): ActionRowBuilder<ButtonBuilder>[] {
  const paymentMap = new Map(payments.map((p) => [p.userId, p.paid]));
  const buttons: ButtonBuilder[] = [];

  for (const ut of userTotals) {
    const paid = paymentMap.get(ut.userId) ?? false;
    const button = buildUserVenmoButton(session, ut, paid, primaryVenmoHandle, displayName);
    if (button) buttons.push(button);
  }

  return chunkButtonRows(buttons);
}

export function buildUserEmbed(
  ut: UserTotal,
  paid: boolean,
  splits: SplitEntry[],
  session: ReceiptSession,
  displayName: DisplayNameResolver,
  primaryVenmoHandle: string | null = null,
): EmbedBuilder {
  const splitMap = buildSplitMap(splits);
  const name = displayName(ut.userId);
  const statusIcon = paid ? "✅ PAID" : "❌ UNPAID";

  const embed = new EmbedBuilder()
    .setColor(paid ? 0x2ecc71 : 0xe74c3c)
    .setTitle(`${name} — $${ut.grandTotal.toFixed(2)} ${statusIcon}`);

  // Split items are summarized in one line here; full split details live in the
  // summary header embed so per-user embeds stay compact on large receipts.
  let splitItemsTotal = 0;
  const itemLines = ut.items.flatMap((item) => {
    const itemSplits = splitMap.get(item.index);
    if (itemSplits && itemSplits.length > 1) {
      splitItemsTotal += item.amount;
      return [];
    }
    return [`${INDENT}**${item.index}.** ${item.name} — $${item.amount.toFixed(2)}`];
  });
  if (splitItemsTotal > 0) {
    itemLines.push(`${INDENT}Split Items - $${splitItemsTotal.toFixed(2)}`);
  }

  addChunkedFields(embed, "Items", itemLines);

  const tipAmount = session.tipAmount ?? 0;
  const tipStr = session.tipAmount !== null
    ? `Tip: $${ut.tipShare.toFixed(2)}`
    : "Tip: not set";
  const footerText = `Items: $${ut.itemsTotal.toFixed(2)} | Tax: $${ut.taxShare.toFixed(2)} | ${tipStr} | Total: $${ut.grandTotal.toFixed(2)}`;
  embed.setFooter({ text: footerText });

  const venmoNote = buildVenmoPayNote(session, ut, paid, primaryVenmoHandle, displayName);
  if (venmoNote) {
    embed.addFields({ name: "Venmo", value: venmoNote, inline: false });
  }

  return embed;
}

export function buildSummaryEmbeds(
  session: ReceiptSession,
  items: LineItem[],
  userTotals: UserTotal[],
  payments: { userId: string; paid: boolean }[],
  splits: SplitEntry[],
  displayName: DisplayNameResolver,
  primaryVenmoHandle: string | null = null,
): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const paymentMap = new Map(payments.map((p) => [p.userId, p.paid]));

  const unclaimed = items.filter((i) => !i.claimedByUserId);
  const allClaimed = unclaimed.length === 0;
  const allPaid = allClaimed && payments.length > 0 && payments.every((p) => p.paid);

  const tipAmount = session.tipAmount ?? 0;
  const tipStr = session.tipAmount !== null ? `$${tipAmount.toFixed(2)}` : "not set";
  const discountAmount = session.discountAmount ?? 0;
  const computedTotal = session.subtotal - discountAmount + session.taxAmount + tipAmount;
  const discountStr = discountAmount > 0 ? ` | Discount: -$${discountAmount.toFixed(2)}` : "";
  const footerText = `Subtotal: $${session.subtotal.toFixed(2)}${discountStr} | Tax: $${session.taxAmount.toFixed(2)} | Tip: ${tipStr} | Total: $${computedTotal.toFixed(2)}`;

  // Discount factor matches calculator.ts — items are stored raw and adjusted at display time.
  const discountFactor =
    session.subtotal > 0 && discountAmount > 0
      ? (session.subtotal - discountAmount) / session.subtotal
      : 1;

  const embeds: EmbedBuilder[] = [];

  // Embed 1: header + unclaimed items
  const categorySuffix = session.category === 'non_food' ? ' · 🏷️ Non-food' : '';
  const headerEmbed = new EmbedBuilder()
    .setTitle(`🧾 ${session.restaurantName}${categorySuffix}`)
    .setColor(allPaid ? 0x2ecc71 : allClaimed ? 0xf1c40f : 0xe74c3c)
    .setFooter({ text: footerText });

  const descriptionLines: string[] = [];
  if (session.currencyCode !== 'USD') {
    descriptionLines.push(`Converted to USD from ${formatOriginalCurrency(session)}`);
  }

  if (unclaimed.length > 0) {
    const lines = unclaimed.map((i) => {
      const adjusted = Math.round(i.unitPrice * discountFactor * 100) / 100;
      return `${INDENT}**${i.index}.** ${i.name} — $${adjusted.toFixed(2)}`;
    });
    addChunkedFields(headerEmbed, "UNCLAIMED", lines);
  } else {
    descriptionLines.push("All items have been claimed.");
  }

  // Full split details, shown once here instead of repeated in every per-user embed.
  const splitMap = buildSplitMap(splits);
  const splitItems = items.filter((i) => (splitMap.get(i.index)?.length ?? 0) > 1);
  if (splitItems.length > 0) {
    const lines = splitItems.map((i) => {
      const entries = splitMap.get(i.index)!;
      const adjusted = Math.round(i.unitPrice * discountFactor * 100) / 100;
      const allHavePct = entries.every((s) => s.sharePct !== null);
      const detail = allHavePct
        ? entries
            .map((s) => {
              const share = Math.round(adjusted * (s.sharePct! / 100) * 100) / 100;
              return `${displayName(s.userId)} ${s.sharePct!.toFixed(0)}% — $${share.toFixed(2)}`;
            })
            .join(", ")
        : `${entries.map((s) => displayName(s.userId)).join(", ")} — $${(Math.round((adjusted / entries.length) * 100) / 100).toFixed(2)} each`;
      return `${INDENT}**${i.index}.** ${i.name} — $${adjusted.toFixed(2)} (split: ${detail})`;
    });
    addChunkedFields(headerEmbed, "SPLITS", lines);
  }

  if (descriptionLines.length > 0) {
    headerEmbed.setDescription(descriptionLines.join('\n'));
  }

  embeds.push(headerEmbed);

  // One embed per user in the claimed list
  for (const ut of userTotals) {
    const paid = paymentMap.get(ut.userId) ?? false;
    embeds.push(buildUserEmbed(ut, paid, splits, session, displayName, primaryVenmoHandle));
  }

  const components = buildSummaryVenmoComponents(
    session,
    userTotals,
    payments,
    primaryVenmoHandle,
    displayName,
  );

  return { embeds, components };
}

export function formatItemList(taggedUserIds: string[]): string {
  const header = taggedUserIds.map((id) => `<@${id}>`).join(" ");
  const commands = [
    "**Commands:**",
    "`claim 1 3 5` / `c 1 3 5` — claim items by number (ranges work too: `c 1-4` or `c 1 through 4`)",
    "`unclaim 1 3` / `uc 1 3` — release claimed items",
    "`split 3 @user1 @user2` / `s 3 @user1 @user2` — split item(s) between the mentioned users (add `30%` after a mention for uneven splits; you are not auto-included; bare proxy names work too, e.g. `split 3 @user1 alice`)",
    "`roulette join` / `rj` — opt in to a weighted roulette for your claimed items",
    "`tip 20%` / `t 20%` — set tip (primary user only)",
    "`paid` / `p` — mark yourself as paid",
    "_Reply `help` for more commands._",
  ].join("\n");

  return `${header}\n\nReply with the item numbers you want to claim.\n\n${commands}`;
}

export function formatThreadHelp(): EmbedBuilder {
  const lines = [
    "`claim 1 3 5` / `c 1 3 5` — claim items by number (ranges work too: `c 1-4` or `c 1 through 4`)",
    "`unclaim 1 3` / `uc 1 3` — release claimed items",
    "`split 3 5 @user1 @user2` / `s 3 5 @user1 @user2` — split one or more items evenly between the mentioned users (you are NOT auto-included — @ yourself if you want a share)",
    "`split 3 @user1 30% @user2 70%` — split with uneven percentages (must sum to 100%)",
    "`split 3 @user alice 30%` — mix Discord users and `addproxy` names (proxy names are matched case-insensitively)",
    "`split all` / `s all` — split every unclaimed item evenly among everyone (claimed items are left alone). Add `- 3 5` to skip items and/or `- @user` to skip a user, e.g. `split all - 3 - @alice`",
    "`venmo <handle>` / `v <handle>` — set your Venmo handle so others can pay you directly (omit handle to see current, `venmo remove` to clear)",
    "`roulette join` / `rj` — opt in to the roulette pool",
    "`roulette leave` / `rl` — leave the roulette pool",
    "`roulette spin` / `rs` — run the roulette (opted-in users or primary user only)",
    "`roulette` / `roulette status` / `rst` — show current opt-ins",
    "`tip 20%` / `t 20%` — set tip (primary user only)",
    "`discount 5.00` / `discount 15%` / `discount remove` — add, edit, or remove a discount (primary user only)",
    "`paid` / `p` — mark yourself as paid",
    "`unpaid` / `up` — mark yourself as unpaid",
    "`status` / `st` — show current claim status",
    "`sum` / `sm` — show your unpaid totals across all receipts",
    "`sum paid` / `sp` — mark all your unpaid items as paid",
    "`rename TK` / `rn TK` — rename the restaurant (primary user only)",
    "`edit 5 12.50` / `e 5 12.50` — fix an item's price (primary user only)",
    "`add Diet Coke 1.75 2` / `a Diet Coke 1.75` — add item with optional qty (primary user only)",
    "`remove 5` / `rm 3 5 7` — remove items (primary user only)",
    "`adduser @user` / `au @user` — add a new user to the receipt (primary user only)",
    "`addproxy Alice` / `ap Alice` — add a placeholder for someone not in Discord (primary user only)",
    "`rescan <optional hint>` — re-parse the receipt image; include a hint like `rescan item 3 was missed` (primary user only, resets all claims)",
    "`nonfood` / `nf` — mark this receipt as non-food so it won't count on leaderboards (primary user only)",
    "`food` — mark this receipt as food so it will count on leaderboards (primary user only)",
    "`void` — void this receipt and lock the thread (primary user only)",
    "_(Primary user: add `@user` to any command to act on their behalf, or `as <proxyname>` for a proxy user)_",
  ];

  return new EmbedBuilder()
    .setTitle("Receipt thread commands")
    .setDescription(lines.join("\n"));
}

export function formatChannelHelp(): string {
  return [
    "**Channel commands** (mention the bot):",
    "`@bot <receipt image> @user1 @user2` — start a new receipt split and tag participants",
    "`@bot <restaurant name> <image> @user1` — optionally include a restaurant name",
    "`@bot sum` — show your unpaid totals across all receipts",
    "`@bot sum paid` — mark all your unpaid items as paid",
    "`@bot recent [n]` (or just `@bot 10`) — your last n uploaded receipts and their status",
    "`@bot recentpaid [n]` — your last n settled payments (default 5, max 25)",
    "`@bot open` — all your open (unsettled) receipts",
    "`@bot leaderboard` — show the top restaurants and spenders",
    "`@bot leaderboard <restaurant>` — top spenders at one restaurant (e.g. `leaderboard TK`)",
    "`@bot leaderboard <today|week|month|year>` — limit to a recent window",
    "`@bot leaderboard from 2026-01-01 to 2026-03-31` — limit to a date range (`to` optional)",
    "`@bot personal leaderboard` — show your own spending stats",
    "`@bot recommend [n]` — suggest n random places you've eaten before (default 5, max 25)",
    "`@bot rate <restaurant> <0-10>` — rate a restaurant (re-rating updates your score)",
    "`@bot rating <restaurant>` — average rating and everyone's scores for a restaurant",
    "`@bot addtotal <restaurant> <amount>` — manually log a receipt to the leaderboard",
    "`@bot new <location>` — Yelp restaurants near you, similar to your group's favorites, open for at least 2 more hours",
    "`@bot help` — show this message",
  ].join("\n");
}

export function formatUserTotal(ut: UserTotal, tipSet: boolean, name: string): string {
  const itemLines = ut.items
    .map((i) => `${INDENT}**${i.index}.** ${i.name} — $${i.amount.toFixed(2)}`)
    .join("\n");

  let msg = `**${name}**, you claimed:\n${itemLines}\n\n`;
  msg += `Items: $${ut.itemsTotal.toFixed(2)} | Tax: $${ut.taxShare.toFixed(2)}`;
  if (tipSet) {
    msg += ` | Tip: $${ut.tipShare.toFixed(2)}`;
  }
  msg += `\n**Your total: $${ut.grandTotal.toFixed(2)}**`;
  if (!tipSet) {
    msg += `\n_(Tip not yet set — total may change)_`;
  }
  msg += `\n\nReply \`paid\` when you've paid.`;
  return msg;
}
