const fs = require("fs");
const os = require("os");
const path = require("path");

const dbPath = path.join(os.tmpdir(), `splitsmart-demo-followup-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "demo-followup-isolated-test-secret-value";
process.env.NODE_ENV = "test";

const db = require("../database/db");
require("../routes/memberIdentityRoutes");
const { formatDemoUsd, readBalance } = require("../services/demoWallet");
const { formatDemoUsd: browserFormat } = require("../../frontend/js/demo-money");
const finnyTools = require("../services/finnyTools");
const { getGroupLedger } = require("../services/ledger");

const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

function transfers() {
    return db.prepare(`
        SELECT COUNT(*) AS count
        FROM demo_wallet_transactions
        WHERE kind = 'transfer'
    `).get().count;
}

async function main() {
try {
    check(
        "Demo USD labels keep the cent amount and name the currency",
        formatDemoUsd(500000) === "$5,000.00 Demo USD" &&
        formatDemoUsd(1250) === "$12.50 Demo USD" &&
        formatDemoUsd(-1250) === "-$12.50 Demo USD" &&
        formatDemoUsd(0) === "$0.00 Demo USD" &&
        browserFormat(500000) === formatDemoUsd(500000) &&
        browserFormat(-1250) === formatDemoUsd(-1250)
    );

    const user = db.prepare(`
        INSERT INTO users (username, password_hash)
        VALUES ('gina_follow', 'hash')
    `).run();
    const userId = Number(user.lastInsertRowid);
    db.prepare(`
        INSERT INTO demo_wallets (user_id, balance_cents)
        VALUES (?, 500000)
    `).run(userId);

    const group = db.prepare(`
        INSERT INTO groups (name, owner_id) VALUES ('Cabin', ?)
    `).run(userId);
    const groupId = Number(group.lastInsertRowid);
    const gina = db.prepare(`
        INSERT INTO members (group_id, name) VALUES (?, 'Gina')
    `).run(groupId);
    const hank = db.prepare(`
        INSERT INTO members (group_id, name) VALUES (?, 'Hank')
    `).run(groupId);
    const ginaMember = Number(gina.lastInsertRowid);
    const hankMember = Number(hank.lastInsertRowid);
    db.prepare(`
        INSERT INTO group_member_identity (group_id, user_id, member_id)
        VALUES (?, ?, ?)
    `).run(groupId, userId, ginaMember);
    const expense = db.prepare(`
        INSERT INTO expenses (group_id, description, amount_cents, payer_id)
        VALUES (?, 'Cabin supplies', 2000, ?)
    `).run(groupId, hankMember);
    const expenseId = Number(expense.lastInsertRowid);
    db.prepare(`
        INSERT INTO expense_shares (expense_id, member_id, amount_cents)
        VALUES (?, ?, 1000)
    `).run(expenseId, ginaMember);
    db.prepare(`
        INSERT INTO expense_shares (expense_id, member_id, amount_cents)
        VALUES (?, ?, 1000)
    `).run(expenseId, hankMember);

    const ledger = getGroupLedger(groupId);
    const debt = ledger.settlements.find(item =>
        item.fromId === ginaMember && item.toId === hankMember
    );
    const balances = finnyTools.runTool(userId, "get_group_balances", { groupId });
    const settlements = finnyTools.runTool(userId, "get_outstanding_settlements", { groupId });
    const ginaBalance = balances.balances.find(item => item.name === "Gina");
    const hankBalance = balances.balances.find(item => item.name === "Hank");

    check(
        "group balances and settlements show Demo USD without changing the cents",
        debt &&
        debt.amountCents === 1000 &&
        ginaBalance.amountCents === -1000 &&
        hankBalance.amountCents === 1000 &&
        ginaBalance.amount === "$10.00 Demo USD" &&
        hankBalance.amount === "$10.00 Demo USD" &&
        settlements.settlements[0].amountCents === 1000 &&
        settlements.settlements[0].amount === "$10.00 Demo USD" &&
        settlements.settlements[0].currency === "Demo USD"
    );

    db.prepare(`
        INSERT INTO finny_actions (
            id, user_id, group_id, tool_name, status, summary, payload_json
        ) VALUES (?, ?, ?, 'prepare_paypal_payment', 'awaiting_paypal', 'Old PayPal checkout', ?)
    `).run(
        "legacy-awaiting",
        userId,
        groupId,
        JSON.stringify({
            groupId,
            fromId: ginaMember,
            toId: hankMember,
            amountCents: 1000
        })
    );
    db.prepare(`
        INSERT INTO finny_actions (
            id, user_id, group_id, tool_name, status, summary, payload_json
        ) VALUES (?, ?, ?, 'prepare_paypal_payment', 'pending', 'Old pending PayPal card', ?)
    `).run(
        "legacy-pending",
        userId,
        groupId,
        JSON.stringify({
            groupId,
            fromId: ginaMember,
            toId: hankMember,
            amountCents: 1000
        })
    );

    const firstApprove = await finnyTools.approveAction(userId, "legacy-awaiting");
    const secondApprove = await finnyTools.approveAction(userId, "legacy-awaiting");
    const pendingApprove = await finnyTools.approveAction(userId, "legacy-pending");
    const listed = finnyTools.listLegacyActions(userId);
    const awaitingRow = db.prepare(`
        SELECT status FROM finny_actions WHERE id = 'legacy-awaiting'
    `).get();
    const pendingRow = db.prepare(`
        SELECT status FROM finny_actions WHERE id = 'legacy-pending'
    `).get();

    check(
        "approving a legacy PayPal action does not transfer Demo USD",
        firstApprove.status === 409 &&
        firstApprove.body.success === false &&
        secondApprove.status === 409 &&
        pendingApprove.status === 409 &&
        pendingApprove.body.success === false &&
        awaitingRow.status === "awaiting_paypal" &&
        pendingRow.status === "pending" &&
        readBalance(userId) === 500000 &&
        transfers() === 0 &&
        getGroupLedger(groupId).settlements.length === 1 &&
        listed.length === 2 &&
        listed.every(item => item.legacy === true)
    );

    const dismissed = finnyTools.cancelAction(userId, "legacy-awaiting");
    const dismissedPending = finnyTools.cancelAction(userId, "legacy-pending");
    const afterDismiss = await finnyTools.approveAction(userId, "legacy-awaiting");

    check(
        "dismissing a legacy PayPal action clears it and moves no Demo USD",
        dismissed.status === 200 &&
        dismissed.body.success === true &&
        dismissed.body.message === "Legacy PayPal action dismissed. No Demo USD was transferred." &&
        dismissedPending.body.message === "Legacy PayPal action dismissed. No Demo USD was transferred." &&
        db.prepare(`SELECT status FROM finny_actions WHERE id = 'legacy-awaiting'`).get().status === "cancelled" &&
        db.prepare(`SELECT status FROM finny_actions WHERE id = 'legacy-pending'`).get().status === "cancelled" &&
        finnyTools.listLegacyActions(userId).length === 0 &&
        afterDismiss.body.success === false &&
        readBalance(userId) === 500000 &&
        transfers() === 0 &&
        getGroupLedger(groupId).settlements[0].amountCents === 1000
    );
} finally {
    db.close();
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
        fs.rmSync(dbPath + suffix, { force: true });
    }
}

const failed = checks.filter(item => !item.ok);
if (failed.length) {
    console.error(`${failed.length} follow-up check(s) failed`);
    process.exit(1);
}
console.log(`${checks.length} follow-up checks passed`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
