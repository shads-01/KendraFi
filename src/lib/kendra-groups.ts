import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertShopsApprovedInTx, commitmentFail, shopBlockOf } from "@/lib/shop-status";
import { COMMUNITIES } from "@/lib/shop-onboarding";
import { isUuid, paidOf, planFor } from "@/lib/loan-requests";
import { post as walletPost, reference, WalletError } from "@/lib/wallet";
import { callPythonBackend } from "@/lib/zerotrust";
import { notify } from "@/lib/notifications";
import RATE_TABLE from "../../docs/superpowers/contracts/rate-table-v1.2.json";

/** ADR-0009 Grameen rules (rate table v1.2 → grameen, PROPOSED). Never re-typed here. */
export const GRAMEEN = RATE_TABLE.grameen;
const GROUPS = GRAMEEN.groups;
const HOUR = 3_600_000;
const DAY = 86_400_000;

type Tx = Prisma.TransactionClient;
type Shop = { id: string; status: string; community: string };
export type Fail = { error: string; status: number; extra?: Record<string, unknown> };

export class GroupError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
  }
}

// notify() moved to @/lib/notifications (admin P0); re-exported for existing importers.
export { notify };

const tk = (n: number) => `৳${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Validates a group name: 3–40 visible characters. */
export function parseGroupName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const name = v.trim().replace(/\s+/g, " ");
  return name.length >= 3 && name.length <= 40 ? name : null;
}

/** 1 … (max_members − 1) distinct shop ids: the chair is the remaining seat. */
export function parseMemberIds(v: unknown, max = GROUPS.max_members - 1): string[] | null {
  if (!Array.isArray(v) || !v.every(isUuid)) return null;
  const ids = [...new Set(v as string[])];
  return ids.length >= 1 && ids.length <= max ? ids : null;
}

/** The shop's ACTIVE membership, with its group (FORMING or ACTIVE). */
export function activeMembership(profileId: string, db: Tx | typeof prisma = prisma) {
  return db.groupMember.findFirst({ where: { profileId, status: "ACTIVE" }, include: { group: true } });
}

/** Approved shops of the community that are not ACTIVE in any group: the people a chair can invite. */
async function invitable(community: string, ids: string[], db: Tx | typeof prisma) {
  const shops = await db.shopProfile.findMany({
    where: { id: { in: ids }, community, status: "APPROVED", groupMemberships: { none: { status: "ACTIVE" } } },
    select: { id: true },
  });
  return shops.length === ids.length;
}

async function centreFor(tx: Tx, community: string, chiefId: string) {
  const found = await tx.kendraCentre.findUnique({ where: { community } });
  if (found) return found;
  const label = COMMUNITIES.find((c) => c.id === community)?.en ?? community;
  return tx.kendraCentre.create({ data: { community, name: `${label} Kendra`, chiefProfileId: chiefId } });
}

const shopName = async (id: string, db: Tx | typeof prisma = prisma) =>
  (await db.shopProfile.findUnique({ where: { id }, select: { shopName: true } }))?.shopName ?? "";

/** A shop starts a group as its chair and invites neighbours from its community. The centre is made on first use. */
export async function createGroup(shop: Shop, name: string, memberIds: string[]): Promise<{ id: string } | Fail> {
  const block = shopBlockOf(shop.status);
  if (block) return block;
  if (memberIds.includes(shop.id)) return { error: "invalid_members", status: 400 };
  if (await activeMembership(shop.id)) return { error: "already_in_group", status: 409 };
  try {
    return await prisma.$transaction(async (tx) => {
      await assertShopsApprovedInTx(tx, [shop.id]);
      if (!(await invitable(shop.community, memberIds, tx))) throw new GroupError("member_not_available", 400);
      const centre = await centreFor(tx, shop.community, shop.id);
      const groups = await tx.kendraGroup.count({ where: { centreId: centre.id } });
      if (groups >= GROUPS.max_groups_per_centre) throw new GroupError("centre_full", 409);
      const group = await tx.kendraGroup.create({ data: { centreId: centre.id, name, chairProfileId: shop.id } });
      await tx.groupMember.create({ data: { groupId: group.id, profileId: shop.id, role: "CHAIR", status: "ACTIVE", respondedAt: new Date() } });
      await tx.groupMember.createMany({ data: memberIds.map((profileId) => ({ groupId: group.id, profileId })) });
      await tx.groupFund.create({ data: { groupId: group.id } });
      const chair = await shopName(shop.id, tx);
      await notify(tx, memberIds.map((profileId) => ({
        profileId, kind: "GROUP_INVITE",
        titleEn: `${chair} invited you to the group "${name}"`, titleBn: `${chair} আপনাকে "${name}" দলে আমন্ত্রণ জানিয়েছেন`,
        bodyEn: `Open Kendra to accept or decline within ${GROUPS.invite_hours} hours. Members guarantee each other's loans and save weekly.`,
        bodyBn: `${GROUPS.invite_hours} ঘণ্টার মধ্যে কেন্দ্র পাতায় গিয়ে গ্রহণ বা প্রত্যাখ্যান করুন। সদস্যরা একে অপরের ঋণের জামিনদার হন ও প্রতি সপ্তাহে সঞ্চয় করেন।`,
      })));
      return { id: group.id };
    });
  } catch (e) {
    if (e instanceof GroupError) return { error: e.code, status: e.status };
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "already_in_group", status: 409 };
    throw e;
  }
}

/** An invitee accepts or declines. The group turns ACTIVE when enough members have accepted. */
export async function respondToInvite(groupId: string, shop: Shop, accept: boolean): Promise<{ ok: true; groupStatus: string } | Fail> {
  const member = await prisma.groupMember.findUnique({ where: { groupId_profileId: { groupId, profileId: shop.id } }, include: { group: true } });
  if (!member) return { error: "not_found", status: 404 };
  if (member.status !== "INVITED") return { error: "not_invited", status: 409 };
  if (member.invitedAt.getTime() + GROUPS.invite_hours * HOUR < Date.now()) return { error: "invite_expired", status: 409 };
  const now = new Date();
  try {
    return await prisma.$transaction(async (tx) => {
      await assertShopsApprovedInTx(tx, [shop.id]);
      await tx.$queryRaw`SELECT id FROM kendra_groups WHERE id = ${groupId}::uuid FOR UPDATE`;
      if (accept) {
        const size = await tx.groupMember.count({ where: { groupId, status: "ACTIVE" } });
        if (size >= GROUPS.max_members) throw new GroupError("group_full", 409);
      }
      await tx.groupMember.update({ where: { id: member.id }, data: { status: accept ? "ACTIVE" : "DECLINED", respondedAt: now } });
      let groupStatus = member.group.status;
      if (accept && member.group.status === "FORMING") {
        const size = await tx.groupMember.count({ where: { groupId, status: "ACTIVE" } });
        if (size >= GROUPS.min_members_to_activate) {
          await tx.kendraGroup.update({ where: { id: groupId }, data: { status: "ACTIVE", activatedAt: now } });
          groupStatus = "ACTIVE";
        }
      }
      const who = await shopName(shop.id, tx);
      await notify(tx, [{
        profileId: member.group.chairProfileId, kind: accept ? "GROUP_JOINED" : "GROUP_DECLINED",
        titleEn: accept ? `${who} joined "${member.group.name}"` : `${who} declined "${member.group.name}"`,
        titleBn: accept ? `${who} "${member.group.name}" দলে যোগ দিয়েছেন` : `${who} "${member.group.name}" দলে যোগ দেননি`,
        bodyEn: groupStatus === "ACTIVE" && member.group.status === "FORMING" ? "The group is now active: members can save and borrow together." : "See the Kendra page for the group.",
        bodyBn: groupStatus === "ACTIVE" && member.group.status === "FORMING" ? "দল এখন সক্রিয়: সদস্যরা একসাথে সঞ্চয় ও ঋণ নিতে পারবেন।" : "দলের বিস্তারিত কেন্দ্র পাতায়।",
      }]);
      return { ok: true as const, groupStatus };
    });
  } catch (e) {
    if (e instanceof GroupError) return { error: e.code, status: e.status };
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    // The one-active-group index: the shop joined another group meanwhile.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "already_in_group", status: 409 };
    throw e;
  }
}

/** The chair invites more neighbours while seats are free. */
export async function inviteMore(groupId: string, shop: Shop, memberIds: string[]): Promise<{ ok: true } | Fail> {
  const group = await prisma.kendraGroup.findUnique({ where: { id: groupId }, include: { members: true } });
  if (!group) return { error: "not_found", status: 404 };
  if (group.chairProfileId !== shop.id) return { error: "chair_only", status: 403 };
  const taken = group.members.filter((m) => m.status === "ACTIVE" || m.status === "INVITED").map((m) => m.profileId);
  if (memberIds.some((id) => taken.includes(id))) return { error: "already_invited", status: 409 };
  if (taken.length + memberIds.length > GROUPS.max_members) return { error: "group_full", status: 409 };
  if (!(await invitable(shop.community, memberIds, prisma))) return { error: "member_not_available", status: 400 };
  const chair = await shopName(shop.id);
  try {
  await prisma.$transaction(async (tx) => {
    await assertShopsApprovedInTx(tx, [shop.id]);
    for (const profileId of memberIds) {
      await tx.groupMember.upsert({
        where: { groupId_profileId: { groupId, profileId } },
        create: { groupId, profileId },
        update: { status: "INVITED", invitedAt: new Date(), respondedAt: null },
      });
    }
    await notify(tx, memberIds.map((profileId) => ({
      profileId, kind: "GROUP_INVITE",
      titleEn: `${chair} invited you to the group "${group.name}"`, titleBn: `${chair} আপনাকে "${group.name}" দলে আমন্ত্রণ জানিয়েছেন`,
      bodyEn: `Open Kendra to accept or decline within ${GROUPS.invite_hours} hours.`, bodyBn: `${GROUPS.invite_hours} ঘণ্টার মধ্যে কেন্দ্র পাতায় গিয়ে উত্তর দিন।`,
    })));
  });
  } catch (e) {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    throw e;
  }
  return { ok: true };
}

// ---------------------------------------------------------------- centre meetings

/** YYYY-MM-DD, not in the future, at most 14 days back. */
export function parseMeetingDay(v: unknown, now = new Date()): Date | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return d.getTime() <= today && d.getTime() >= today - 14 * DAY ? d : null;
}

/** The centre chief, or the chair of an ACTIVE group in the centre, records a weekly meeting and who came. */
export async function recordMeeting(shop: Shop, heldOn: Date, presentIds: string[], note: string | null): Promise<{ id: string } | Fail> {
  const centre = await prisma.kendraCentre.findUnique({
    where: { community: shop.community },
    include: { groups: { where: { status: "ACTIVE" }, include: { members: { where: { status: "ACTIVE" }, select: { profileId: true } } } } },
  });
  if (!centre) return { error: "no_centre", status: 404 };
  const chairs = centre.groups.map((g) => g.chairProfileId);
  if (centre.chiefProfileId !== shop.id && !chairs.includes(shop.id)) return { error: "chief_or_chair_only", status: 403 };
  const members = centre.groups.flatMap((g) => g.members.map((m) => m.profileId));
  if (members.length === 0) return { error: "no_active_groups", status: 409 };
  if (presentIds.some((id) => !members.includes(id))) return { error: "not_a_member", status: 400 };
  try {
    const meeting = await prisma.$transaction(async (tx) => {
      await assertShopsApprovedInTx(tx, [shop.id]);
      return tx.centreMeeting.create({
        data: {
          centreId: centre.id, heldOn, recordedByProfileId: shop.id, note,
          attendance: { create: members.map((profileId) => ({ profileId, present: presentIds.includes(profileId) })) },
        },
      });
    });
    return { id: meeting.id };
  } catch (e) {
    const blocked = commitmentFail(e);
    if (blocked) return blocked;
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "meeting_exists", status: 409 };
    throw e;
  }
}

// ---------------------------------------------------------------- savings and the group fund

type Split = { amount_bdt: number; group_fund_bdt: number; personal_bdt: number; group_fund_share_bps: number };

async function savingsEntry(tx: Tx, data: {
  account: "PERSONAL" | "GROUP_FUND"; profileId?: string; groupId?: string; actorProfileId: string; kind: string;
  direction: "IN" | "OUT"; amountBdt: number; balanceAfterBdt: Prisma.Decimal; loanRequestId?: string | null; reference: string; note?: string;
}) {
  return tx.savingsEntry.create({
    data: { ...data, amountBdt: new Prisma.Decimal(data.amountBdt.toFixed(2)), profileId: data.profileId ?? null, groupId: data.groupId ?? null },
  });
}

/** Moves the group fund (a debit only when the balance covers it). */
async function moveFund(tx: Tx, groupId: string, amount: number, direction: "IN" | "OUT") {
  const d = new Prisma.Decimal(amount.toFixed(2));
  try {
    return await tx.groupFund.update({
      where: direction === "IN" ? { groupId } : { groupId, balanceBdt: { gte: d } },
      data: { balanceBdt: direction === "IN" ? { increment: d } : { decrement: d } },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") throw new WalletError("fund_insufficient", 409);
    throw e;
  }
}

/** Weekly savings from the wallet: the engine splits it between personal savings and the group fund. */
export async function deposit(shop: Shop, amountBdt: number): Promise<{ ok: true; split: Split } | Fail> {
  const m = await activeMembership(shop.id);
  if (!m || m.group.status !== "ACTIVE") return { error: "no_active_group", status: 409 };
  const split = await callPythonBackend<Split>("/api/kendra/savings-split", { amount_bdt: amountBdt });
  const ref = reference();
  try {
    await prisma.$transaction(async (tx) => {
      await walletPost(tx, { profileId: shop.id, kind: "SAVINGS_OUT", amountBdt, reference: ref, note: `Weekly savings · ${m.group.name}` });
      const acct = await tx.savingsAccount.upsert({
        where: { profileId: shop.id },
        create: { profileId: shop.id, balanceBdt: new Prisma.Decimal(split.personal_bdt.toFixed(2)) },
        update: { balanceBdt: { increment: new Prisma.Decimal(split.personal_bdt.toFixed(2)) } },
      });
      await savingsEntry(tx, { account: "PERSONAL", profileId: shop.id, actorProfileId: shop.id, kind: "DEPOSIT", direction: "IN", amountBdt: split.personal_bdt, balanceAfterBdt: acct.balanceBdt, reference: ref });
      if (split.group_fund_bdt > 0) {
        const fund = await moveFund(tx, m.groupId, split.group_fund_bdt, "IN");
        await savingsEntry(tx, { account: "GROUP_FUND", groupId: m.groupId, actorProfileId: shop.id, kind: "FUND_IN", direction: "IN", amountBdt: split.group_fund_bdt, balanceAfterBdt: fund.balanceBdt, reference: ref });
      }
    });
  } catch (e) {
    if (e instanceof WalletError) return { error: e.code, status: e.status };
    throw e;
  }
  return { ok: true, split };
}

/** Personal savings back to the wallet; locked while the shop is repaying a loan of its own. */
export async function withdraw(shop: Shop, amountBdt: number): Promise<{ ok: true } | Fail> {
  const repaying = await prisma.loanRequest.count({ where: { borrowerProfileId: shop.id, status: "DISBURSED" } });
  if (repaying > 0) return { error: "savings_locked", status: 409 };
  const d = new Prisma.Decimal(amountBdt.toFixed(2));
  const ref = reference();
  try {
    await prisma.$transaction(async (tx) => {
      let acct;
      try {
        acct = await tx.savingsAccount.update({ where: { profileId: shop.id, balanceBdt: { gte: d } }, data: { balanceBdt: { decrement: d } } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") throw new WalletError("insufficient_savings", 409);
        throw e;
      }
      await savingsEntry(tx, { account: "PERSONAL", profileId: shop.id, actorProfileId: shop.id, kind: "WITHDRAW", direction: "OUT", amountBdt, balanceAfterBdt: acct.balanceBdt, reference: ref });
      await walletPost(tx, { profileId: shop.id, kind: "SAVINGS_IN", amountBdt, reference: ref, note: "Savings withdrawal" });
    });
  } catch (e) {
    if (e instanceof WalletError) return { error: e.code, status: e.status };
    throw e;
  }
  return { ok: true };
}

/** Pays back group-fund advances, oldest first, from the wallet. The amount must not exceed what is owed. */
export async function repayAdvance(shop: Shop, amountBdt: number): Promise<{ ok: true } | Fail> {
  const owed = await prisma.$queryRaw<{ id: string; group_id: string; open: Prisma.Decimal }[]>`
    SELECT id::text, group_id::text, amount_bdt - repaid_bdt AS open FROM group_fund_advances
    WHERE profile_id = ${shop.id}::uuid AND repaid_bdt < amount_bdt ORDER BY created_at ASC LIMIT 1`;
  const adv = owed[0];
  if (!adv) return { error: "no_advance", status: 409 };
  const d = new Prisma.Decimal(amountBdt.toFixed(2));
  if (d.gt(adv.open)) return { error: "over_advance", status: 400 };
  const ref = reference();
  try {
    await prisma.$transaction(async (tx) => {
      // Postgres does the subtraction: the row only moves while enough is still owed.
      const moved = await tx.$executeRaw`UPDATE group_fund_advances SET repaid_bdt = repaid_bdt + ${d}, updated_at = now()
        WHERE id = ${adv.id}::uuid AND amount_bdt - repaid_bdt >= ${d}`;
      if (moved === 0) throw new WalletError("over_advance", 400);
      await walletPost(tx, { profileId: shop.id, kind: "FUND_REPAY_OUT", amountBdt, reference: ref, note: "Group fund advance repaid" });
      const fund = await moveFund(tx, adv.group_id, amountBdt, "IN");
      await savingsEntry(tx, { account: "GROUP_FUND", groupId: adv.group_id, actorProfileId: shop.id, kind: "ADVANCE_REPAID", direction: "IN", amountBdt, balanceAfterBdt: fund.balanceBdt, reference: ref });
    });
  } catch (e) {
    if (e instanceof WalletError) return { error: e.code, status: e.status };
    throw e;
  }
  return { ok: true };
}

/** Inside the repayment transaction: the group fund pays for the borrower, which then owes it back. */
export async function fundPays(tx: Tx, p: { groupId: string; chairId: string; borrowerId: string; loanRequestId: string; amountBdt: number; reference: string }) {
  const fund = await moveFund(tx, p.groupId, p.amountBdt, "OUT");
  await savingsEntry(tx, {
    account: "GROUP_FUND", groupId: p.groupId, actorProfileId: p.chairId, kind: "FUND_COVER", direction: "OUT", amountBdt: p.amountBdt,
    balanceAfterBdt: fund.balanceBdt, loanRequestId: p.loanRequestId, reference: p.reference, note: "Arrears paid for a member",
  });
  await tx.groupFundAdvance.create({
    data: { groupId: p.groupId, profileId: p.borrowerId, loanRequestId: p.loanRequestId, amountBdt: new Prisma.Decimal(p.amountBdt.toFixed(2)) },
  });
  await notify(tx, [{
    profileId: p.borrowerId, kind: "FUND_COVERED", loanRequestId: p.loanRequestId,
    titleEn: `Your group fund paid ${tk(p.amountBdt)} of your arrears`, titleBn: `দলের তহবিল আপনার বকেয়া ${tk(p.amountBdt)} দিয়েছে`,
    bodyEn: "You owe this back to the group fund. Pay it from the Kendra page.", bodyBn: "এই টাকা দলের তহবিলে ফেরত দিতে হবে। কেন্দ্র পাতা থেকে দিন।",
  }]);
}

// ---------------------------------------------------------------- overview (GET /api/groups)

const PARTY = { select: { id: true, shopName: true, fullName: true } } as const;

/** Everything the Kendra page shows for one shop: its group, invites, centre and meetings, savings and fund. */
export async function groupOverview(shop: Shop) {
  const [membership, invites, centre, savings, advances] = await Promise.all([
    prisma.groupMember.findFirst({
      where: { profileId: shop.id, status: "ACTIVE" },
      include: { group: { include: { members: { where: { status: { in: ["ACTIVE", "INVITED"] } }, include: { profile: PARTY }, orderBy: { invitedAt: "asc" } }, fund: true } } },
    }),
    prisma.groupMember.findMany({
      where: { profileId: shop.id, status: "INVITED", invitedAt: { gte: new Date(Date.now() - GROUPS.invite_hours * HOUR) } },
      include: { group: { include: { members: { where: { role: "CHAIR" }, include: { profile: PARTY } } } } },
    }),
    prisma.kendraCentre.findUnique({
      where: { community: shop.community },
      include: {
        groups: { include: { members: { where: { status: "ACTIVE" }, include: { profile: PARTY } } }, orderBy: { createdAt: "asc" } },
        meetings: { orderBy: { heldOn: "desc" }, take: 8, include: { attendance: true } },
      },
    }),
    prisma.savingsAccount.findUnique({ where: { profileId: shop.id } }),
    prisma.groupFundAdvance.findMany({ where: { profileId: shop.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const group = membership?.group ?? null;
  const [personalEntries, fundEntries, attendance] = await Promise.all([
    prisma.savingsEntry.findMany({ where: { account: "PERSONAL", profileId: shop.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    group ? prisma.savingsEntry.findMany({ where: { account: "GROUP_FUND", groupId: group.id }, orderBy: { createdAt: "desc" }, take: 20 }) : Promise.resolve([]),
    prisma.meetingAttendance.groupBy({ by: ["present"], where: { profileId: shop.id }, _count: { _all: true } }),
  ]);
  const entry = (e: (typeof personalEntries)[number]) => ({
    id: e.id, kind: e.kind, direction: e.direction, amountBdt: Number(e.amountBdt), balanceAfterBdt: Number(e.balanceAfterBdt),
    loanRequestId: e.loanRequestId, reference: e.reference, note: e.note, at: e.createdAt.toISOString(),
  });
  const count = (present: boolean) => attendance.find((a) => a.present === present)?._count._all ?? 0;

  // The chair sees each member's loan that is being repaid, with the engine's arrears, to pay from the fund.
  const memberLoans: { loanRequestId: string; borrowerId: string; borrowerName: string; arrearsBdt: number | null; outstandingBdt: number | null; standing: string | null }[] = [];
  if (group && group.chairProfileId === shop.id && group.status === "ACTIVE") {
    const loans = await prisma.loanRequest.findMany({
      where: { status: "DISBURSED", borrowerProfileId: { in: group.members.filter((m) => m.status === "ACTIVE").map((m) => m.profileId) } },
      include: { borrower: { select: { shopName: true } } },
    });
    for (const l of loans) {
      const plan = await planFor(l, await paidOf(l.id)).catch(() => null);
      memberLoans.push({
        loanRequestId: l.id, borrowerId: l.borrowerProfileId, borrowerName: l.borrower.shopName,
        arrearsBdt: plan?.arrears_bdt ?? null, outstandingBdt: plan?.outstanding_bdt ?? null, standing: plan?.standing ?? null,
      });
    }
  }
  return {
    rules: GRAMEEN,
    group: group && {
      id: group.id, name: group.name, status: group.status, isChair: group.chairProfileId === shop.id,
      activatedAt: group.activatedAt?.toISOString() ?? null, fundBdt: Number(group.fund?.balanceBdt ?? 0), memberLoans,
      members: group.members.map((m) => ({
        id: m.profileId, shopName: m.profile.shopName, ownerName: m.profile.fullName, role: m.role, status: m.status, isYou: m.profileId === shop.id,
      })),
    },
    invites: invites.map((i) => ({
      groupId: i.groupId, name: i.group.name, chair: i.group.members[0]?.profile.shopName ?? "", status: i.group.status,
      expiresAt: new Date(i.invitedAt.getTime() + GROUPS.invite_hours * HOUR).toISOString(),
    })),
    centre: centre && {
      id: centre.id, name: centre.name, meetingWeekday: centre.meetingWeekday, isChief: centre.chiefProfileId === shop.id,
      canRecord: centre.chiefProfileId === shop.id || centre.groups.some((g) => g.status === "ACTIVE" && g.chairProfileId === shop.id),
      groups: centre.groups.map((g) => ({
        id: g.id, name: g.name, status: g.status, chairId: g.chairProfileId,
        members: g.members.map((m) => ({ id: m.profileId, shopName: m.profile.shopName, role: m.role })),
      })),
      meetings: centre.meetings.map((mt) => ({
        id: mt.id, heldOn: mt.heldOn.toISOString().slice(0, 10), note: mt.note,
        present: mt.attendance.filter((a) => a.present).length, total: mt.attendance.length,
        youWere: mt.attendance.find((a) => a.profileId === shop.id)?.present ?? null,
      })),
    },
    attendance: { present: count(true), absent: count(false) },
    savings: {
      balanceBdt: Number(savings?.balanceBdt ?? 0),
      locked: (await prisma.loanRequest.count({ where: { borrowerProfileId: shop.id, status: "DISBURSED" } })) > 0,
      entries: personalEntries.map(entry),
      fundEntries: fundEntries.map(entry),
    },
    advances: advances.map((a) => ({ id: a.id, loanRequestId: a.loanRequestId, amountBdt: Number(a.amountBdt), repaidBdt: Number(a.repaidBdt), at: a.createdAt.toISOString() })),
  };
}

export type GroupOverview = Awaited<ReturnType<typeof groupOverview>>;
