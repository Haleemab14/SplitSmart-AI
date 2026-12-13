const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const dbPath = path.join(os.tmpdir(), `splitsmart-demo-wallet-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "demo-wallet-isolated-test-secret-value";
process.env.NODE_ENV = "test";

const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const db = require("../database/db");
const authRoutes = require("../routes/authRoutes");
const groupRoutes = require("../routes/groupRoutes");
const expenseRoutes = require("../routes/expenseRoutes");
const paymentRoutes = require("../routes/payments");
const authenticateUser = require("../middleware/authMiddleware");
const wallet = require("../services/demoWallet");
const { getGroupLedger } = require("../services/ledger");

const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

function request(server, { method, url, body, cookie }) {
    return new Promise((resolve, reject) => {
        const { port } = server.address();
        const payload = body === undefined ? null : JSON.stringify(body);
        const headers = {};
        if (cookie) headers.cookie = cookie;
        if (payload) {
            headers["content-type"] = "application/json";
            headers["content-length"] = Buffer.byteLength(payload);
        }
        const req = http.request({
            hostname: "127.0.0.1",
            port,
            path: url,
            method,
            headers
        }, res => {
            const chunks = [];
            res.on("data", chunk => chunks.push(chunk));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let parsed = {};
                try {
                    parsed = text ? JSON.parse(text) : {};
                } catch (error) {
                    parsed = { parseError: true, text };
                }
                resolve({
                    status: res.statusCode,
                    body: parsed,
                    headers: res.headers
                });
            });
        });
        req.on("error", reject);
        req.end(payload || undefined);
    });
}

function authCookie(response) {
    const raw = response.headers["set-cookie"] || [];
    const list = Array.isArray(raw) ? raw : [raw];
    const match = list.find(item => String(item).startsWith("authToken="));
    return match ? String(match).split(";")[0] : "";
}

function userId(username) {
    return db.prepare("SELECT id FROM users WHERE username = ?").get(username).id;
}

function balance(user) {
    return wallet.readBalance(user);
}

function openingCount(user) {
    return db.prepare(`
        SELECT COUNT(*) AS count
        FROM demo_wallet_transactions
        WHERE kind = 'opening_credit' AND to_user_id = ?
    `).get(user).count;
}

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/auth", authRoutes);
app.use("/api", authenticateUser);
app.use("/api/groups", groupRoutes);
app.use("/api/groups", expenseRoutes);
app.use("/api", paymentRoutes);

async function register(server, username) {
    const response = await request(server, {
        method: "POST",
        url: "/api/auth/register",
        body: { username, password: "demo-password-1" }
    });
    return { response, cookie: authCookie(response), id: userId(username) };
}

async function main() {
    const server = await new Promise(resolve => {
        const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });

    try {
        const alice = await register(server, "alice_dw");
        const bob = await register(server, "bob_dw");

        check(
            "a new account receives exactly $5,000.00 Demo USD",
            alice.response.status === 201 &&
            alice.response.body.demoWallet.balanceCents === 500000 &&
            alice.response.body.demoWallet.currency === "Demo USD" &&
            alice.response.body.demoWallet.notice === "Demo USD – No real monetary value" &&
            balance(alice.id) === 500000 &&
            openingCount(alice.id) === 1
        );

        const aliceLogin = await request(server, {
            method: "POST",
            url: "/api/auth/login",
            body: { username: "alice_dw", password: "demo-password-1" }
        });
        check(
            "login never grants another opening credit",
            aliceLogin.status === 200 &&
            balance(alice.id) === 500000 &&
            openingCount(alice.id) === 1
        );

        const walletView = await request(server, {
            method: "GET",
            url: "/api/wallet",
            cookie: alice.cookie
        });
        check(
            "reading the wallet does not grant another credit",
            walletView.status === 200 &&
            walletView.body.balanceCents === 500000 &&
            walletView.body.openingCreditCents === 500000 &&
            walletView.body.currency === "Demo USD" &&
            openingCount(alice.id) === 1
        );

        const repeatGrant = wallet.grantOpeningCredit(alice.id);
        check(
            "an existing credited account receives no additional credits",
            repeatGrant.granted === false &&
            balance(alice.id) === 500000 &&
            openingCount(alice.id) === 1
        );

        const oldHash = bcrypt.hashSync("old-password-1", 4);
        db.prepare(`
            INSERT INTO users (username, password_hash)
            VALUES (?, ?)
        `).run("old_account", oldHash);
        const oldId = userId("old_account");
        const oldLogin = await request(server, {
            method: "POST",
            url: "/api/auth/login",
            body: { username: "old_account", password: "old-password-1" }
        });
        const oldWallet = await request(server, {
            method: "GET",
            url: "/api/wallet",
            cookie: authCookie(oldLogin)
        });
        check(
            "an existing account is not backfilled on login or refresh",
            oldLogin.status === 200 &&
            oldWallet.body.balanceCents === 0 &&
            oldWallet.body.openingCreditCents === 0 &&
            openingCount(oldId) === 0 &&
            db.prepare("SELECT user_id FROM demo_wallets WHERE user_id = ?").get(oldId) == null
        );

        let atomicError = null;
        try {
            db.transaction(() => {
                wallet.registerUserWithCredit({
                    username: "atomic_user",
                    passwordHash: "hash"
                });
                throw new Error("abort-registration");
            })();
        } catch (error) {
            atomicError = error;
        }
        check(
            "registration and the opening credit roll back together",
            atomicError &&
            atomicError.message === "abort-registration" &&
            db.prepare("SELECT id FROM users WHERE username = ?").get("atomic_user") == null &&
            db.prepare("SELECT COUNT(*) AS count FROM demo_wallets").get().count === 2
        );

        const paid = await request(server, {
            method: "POST",
            url: "/api/wallet/transfers",
            cookie: alice.cookie,
            body: {
                username: "bob_dw",
                amountCents: 1500,
                idempotencyKey: "transfer-key-1500",
                balanceCents: 1,
                fromUserId: bob.id
            }
        });
        check(
            "a transfer deducts the payer and credits the recipient",
            paid.status === 200 &&
            paid.body.success === true &&
            paid.body.receipt.id &&
            paid.body.receipt.currency === "Demo USD" &&
            paid.body.receipt.notice === "Demo USD – No real monetary value" &&
            paid.body.receipt.amountCents === 1500 &&
            balance(alice.id) === 498500 &&
            balance(bob.id) === 501500
        );
        check(
            "a frontend balance field cannot set the wallet balance",
            balance(alice.id) === 498500 &&
            balance(bob.id) === 501500
        );

        const duplicate = await request(server, {
            method: "POST",
            url: "/api/wallet/transfers",
            cookie: alice.cookie,
            body: {
                username: "bob_dw",
                amountCents: 1500,
                idempotencyKey: "transfer-key-1500"
            }
        });
        const transferRows = db.prepare(`
            SELECT COUNT(*) AS count
            FROM demo_wallet_transactions
            WHERE kind = 'transfer' AND from_user_id = ? AND to_user_id = ?
        `).get(alice.id, bob.id).count;
        check(
            "a duplicate request does not transfer twice",
            duplicate.status === 200 &&
            duplicate.body.already === true &&
            duplicate.body.receipt.id === paid.body.receipt.id &&
            balance(alice.id) === 498500 &&
            balance(bob.id) === 501500 &&
            transferRows === 1
        );

        const selfPay = await request(server, {
            method: "POST",
            url: "/api/wallet/transfers",
            cookie: alice.cookie,
            body: {
                username: "alice_dw",
                amountCents: 100,
                idempotencyKey: "self-pay-key-01"
            }
        });
        check(
            "self-payment is rejected",
            selfPay.status === 400 &&
            selfPay.body.success === false &&
            balance(alice.id) === 498500
        );

        const low = await register(server, "low_payer");
        await register(server, "low_payee");
        const lowPayeeId = userId("low_payee");
        db.prepare("UPDATE demo_wallets SET balance_cents = ? WHERE user_id = ?").run(40, low.id);
        const short = await request(server, {
            method: "POST",
            url: "/api/wallet/transfers",
            cookie: low.cookie,
            body: {
                username: "low_payee",
                amountCents: 41,
                idempotencyKey: "short-balance-01"
            }
        });
        check(
            "an insufficient balance is rejected and neither balance changes",
            short.status === 409 &&
            short.body.success === false &&
            balance(low.id) === 40 &&
            balance(lowPayeeId) === 500000 &&
            db.prepare(`
                SELECT COUNT(*) AS count
                FROM demo_wallet_transactions
                WHERE idempotency_key = ?
            `).get(`transfer:${low.id}:short-balance-01`).count === 0
        );

        const beforeRollbackAlice = balance(alice.id);
        const beforeRollbackBob = balance(bob.id);
        let rollbackError = null;
        try {
            wallet.transferDemoCredits({
                fromUserId: alice.id,
                toUserId: bob.id,
                amountCents: 250,
                idempotencyKey: "rollback-key-250"
            }, () => {
                throw new Error("boom");
            });
        } catch (error) {
            rollbackError = error;
        }
        check(
            "a failed transfer rolls back both balances",
            rollbackError &&
            rollbackError.message === "boom" &&
            balance(alice.id) === beforeRollbackAlice &&
            balance(bob.id) === beforeRollbackBob &&
            db.prepare(`
                SELECT COUNT(*) AS count
                FROM demo_wallet_transactions
                WHERE idempotency_key = ?
            `).get("rollback-key-250").count === 0
        );

        const anonymous = await request(server, {
            method: "POST",
            url: "/api/wallet/transfers",
            body: {
                username: "bob_dw",
                amountCents: 100,
                idempotencyKey: "anonymous-key-01",
                balanceCents: 999999
            }
        });
        check(
            "an unauthorized request cannot modify a wallet balance",
            anonymous.status === 401 &&
            anonymous.body.success === false &&
            balance(alice.id) === beforeRollbackAlice &&
            balance(bob.id) === beforeRollbackBob
        );

        const gina = await register(server, "gina_dw");
        const hank = await register(server, "hank_dw");
        const created = await request(server, {
            method: "POST",
            url: "/api/groups",
            cookie: gina.cookie,
            body: {
                name: "Cabin",
                members: ["Gina", "Hank"],
                ownerMember: "Gina"
            }
        });
        const groupId = created.body.groupId;
        const members = db.prepare(`
            SELECT id, name FROM members WHERE group_id = ? ORDER BY name COLLATE NOCASE
        `).all(groupId);
        const ginaMember = members.find(member => member.name === "Gina");
        const hankMember = members.find(member => member.name === "Hank");
        db.prepare(`
            INSERT INTO group_member_identity (group_id, user_id, member_id)
            VALUES (?, ?, ?)
        `).run(groupId, hank.id, hankMember.id);

        const expense = await request(server, {
            method: "POST",
            url: `/api/groups/${groupId}/expenses`,
            cookie: gina.cookie,
            body: {
                description: "Cabin supplies",
                amount: 20,
                payerId: hankMember.id
            }
        });
        const ledgerBefore = getGroupLedger(groupId);
        const debt = ledgerBefore.settlements.find(item =>
            item.fromId === ginaMember.id && item.toId === hankMember.id
        );
        db.prepare(`
            INSERT INTO payments (
                group_id, payer_id, payee_id, amount_cents, currency, status
            ) VALUES (?, ?, ?, ?, 'USD', 'PENDING')
        `).run(groupId, ginaMember.id, hankMember.id, 1000);
        db.prepare(`
            INSERT INTO ss_settlement_records (
                group_id, from_member_id, to_member_id, amount_cents, status
            ) VALUES (?, ?, ?, ?, 'unpaid')
        `).run(groupId, ginaMember.id, hankMember.id, 500);

        const settlement = await request(server, {
            method: "POST",
            url: `/api/groups/${groupId}/demo-payments`,
            cookie: gina.cookie,
            body: {
                fromId: ginaMember.id,
                toId: hankMember.id,
                idempotencyKey: "settle-cabin-01"
            }
        });
        const ledgerAfter = getGroupLedger(groupId);
        const paidRecords = db.prepare(`
            SELECT COUNT(*) AS count
            FROM ss_settlement_records
            WHERE group_id = ? AND status = 'paid'
        `).get(groupId).count;
        const expenses = await request(server, {
            method: "GET",
            url: `/api/groups/${groupId}/expenses`,
            cookie: gina.cookie
        });
        check(
            "a settlement is paid only after the demo wallet transfer",
            expense.status === 201 &&
            debt &&
            debt.amountCents === 1000 &&
            settlement.status === 200 &&
            settlement.body.success === true &&
            settlement.body.receipt.amountCents === 1000 &&
            settlement.body.currency === "Demo USD" &&
            balance(gina.id) === 499000 &&
            balance(hank.id) === 501000 &&
            ledgerAfter.settlements.length === 0 &&
            paidRecords === 1 &&
            expenses.body.expenses.length === 1
        );

        const pending = db.prepare(`
            SELECT status FROM payments
            WHERE group_id = ? AND status = 'PENDING'
        `).get(groupId);
        const unpaidNote = db.prepare(`
            SELECT status FROM ss_settlement_records
            WHERE group_id = ? AND status = 'unpaid'
        `).get(groupId);
        check(
            "an older unpaid settlement record is not marked paid",
            pending &&
            pending.status === "PENDING" &&
            unpaidNote &&
            unpaidNote.status === "unpaid"
        );

        const second = await request(server, {
            method: "POST",
            url: `/api/groups/${groupId}/demo-payments`,
            cookie: gina.cookie,
            body: {
                fromId: ginaMember.id,
                toId: hankMember.id,
                idempotencyKey: "settle-cabin-02"
            }
        });
        check(
            "the same settlement cannot be paid twice",
            second.status === 409 &&
            second.body.success === false &&
            balance(gina.id) === 499000 &&
            balance(hank.id) === 501000 &&
            paidRecords === db.prepare(`
                SELECT COUNT(*) AS count
                FROM ss_settlement_records
                WHERE group_id = ? AND status = 'paid'
            `).get(groupId).count
        );

        const stranger = await request(server, {
            method: "POST",
            url: `/api/groups/${groupId}/demo-payments`,
            cookie: hank.cookie,
            body: {
                fromId: ginaMember.id,
                toId: hankMember.id,
                idempotencyKey: "settle-cabin-03"
            }
        });
        check(
            "another user cannot pay someone else's settlement",
            stranger.status === 403 &&
            balance(gina.id) === 499000 &&
            balance(hank.id) === 501000
        );

        const ivy = await register(server, "ivy_dw");
        const jade = await register(server, "jade_dw");
        const brokeGroup = await request(server, {
            method: "POST",
            url: "/api/groups",
            cookie: ivy.cookie,
            body: {
                name: "Trail",
                members: ["Ivy", "Jade"],
                ownerMember: "Ivy"
            }
        });
        const brokeId = brokeGroup.body.groupId;
        const brokeMembers = db.prepare(`
            SELECT id, name FROM members WHERE group_id = ?
        `).all(brokeId);
        const ivyMember = brokeMembers.find(member => member.name === "Ivy");
        const jadeMember = brokeMembers.find(member => member.name === "Jade");
        db.prepare(`
            INSERT INTO group_member_identity (group_id, user_id, member_id)
            VALUES (?, ?, ?)
        `).run(brokeId, jade.id, jadeMember.id);
        await request(server, {
            method: "POST",
            url: `/api/groups/${brokeId}/expenses`,
            cookie: ivy.cookie,
            body: {
                description: "Trail snacks",
                amount: 20,
                payerId: jadeMember.id
            }
        });
        db.prepare("UPDATE demo_wallets SET balance_cents = ? WHERE user_id = ?").run(50, ivy.id);
        const jadeBefore = balance(jade.id);
        const failedSettlement = await request(server, {
            method: "POST",
            url: `/api/groups/${brokeId}/demo-payments`,
            cookie: ivy.cookie,
            body: {
                fromId: ivyMember.id,
                toId: jadeMember.id,
                idempotencyKey: "settle-trail-01"
            }
        });
        const brokeLedger = getGroupLedger(brokeId);
        const brokePaid = db.prepare(`
            SELECT COUNT(*) AS count
            FROM ss_settlement_records
            WHERE group_id = ? AND status = 'paid'
        `).get(brokeId).count;
        const brokeExpense = db.prepare(`
            SELECT COUNT(*) AS count FROM expenses WHERE group_id = ?
        `).get(brokeId).count;
        check(
            "a failed settlement transfer leaves both balances and the expense unpaid",
            failedSettlement.status === 409 &&
            failedSettlement.body.success === false &&
            balance(ivy.id) === 50 &&
            balance(jade.id) === jadeBefore &&
            brokePaid === 0 &&
            brokeExpense === 1 &&
            brokeLedger.settlements.some(item =>
                item.fromId === ivyMember.id &&
                item.toId === jadeMember.id &&
                item.amountCents === 1000
            )
        );
    } finally {
        await new Promise(resolve => server.close(resolve));
        db.close();
        for (const suffix of ["", "-journal", "-wal", "-shm"]) {
            fs.rmSync(dbPath + suffix, { force: true });
        }
    }

    const failed = checks.filter(item => !item.ok);
    if (failed.length) {
        console.error(`${failed.length} demo wallet check(s) failed`);
        process.exit(1);
    }
    console.log(`${checks.length} demo wallet checks passed`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
