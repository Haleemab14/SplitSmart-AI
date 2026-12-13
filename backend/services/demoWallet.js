const crypto = require("crypto");
const db = require("../database/db");

const OPENING_CENTS = 500000;
const MAX_CENTS = 100000000;
const CURRENCY = "Demo USD";
const NOTICE = "Demo USD – No real monetary value";

function formatDemoUsd(cents) {
    const amount = Number(cents);
    const safe = Number.isFinite(amount) ? Math.trunc(amount) : 0;
    const sign = safe < 0 ? "-" : "";
    const absolute = Math.abs(safe);
    return `${sign}$${Math.floor(absolute / 100).toLocaleString("en-US")}.${String(absolute % 100).padStart(2, "0")} Demo USD`;
}

function newPublicId() {
    return `DW-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
}

function normalizeIdempotencyKey(value) {
    const key = String(value || "").trim();
    return /^[A-Za-z0-9_-]{8,80}$/.test(key) ? key : "";
}

function readBalance(userId) {
    const row = db.prepare(`
        SELECT balance_cents
        FROM demo_wallets
        WHERE user_id = ?
    `).get(userId);

    return row ? row.balance_cents : 0;
}

function openingCredit(userId) {
    return db.prepare(`
        SELECT public_id, amount_cents, created_at
        FROM demo_wallet_transactions
        WHERE kind = 'opening_credit' AND to_user_id = ?
    `).get(userId) || null;
}

function receiptFromRow(row, names = {}) {
    return {
        id: row.public_id,
        status: row.status,
        kind: row.kind,
        amountCents: row.amount_cents,
        currency: CURRENCY,
        notice: NOTICE,
        fromUserId: row.from_user_id || null,
        toUserId: row.to_user_id || null,
        fromUsername: names.fromUsername || null,
        toUsername: names.toUsername || null,
        groupId: row.group_id || null,
        createdAt: row.created_at
    };
}

function grantOpeningCredit(userId) {
    const existingCredit = openingCredit(userId);
    if (existingCredit) {
        return {
            granted: false,
            balanceCents: readBalance(userId),
            transactionId: existingCredit.public_id
        };
    }

    const wallet = db.prepare(`
        SELECT user_id
        FROM demo_wallets
        WHERE user_id = ?
    `).get(userId);

    if (wallet) {
        return {
            granted: false,
            balanceCents: readBalance(userId),
            transactionId: null
        };
    }

    const publicId = `DW-OPEN-${userId}`;
    db.prepare(`
        INSERT INTO demo_wallets (user_id, balance_cents)
        VALUES (?, ?)
    `).run(userId, OPENING_CENTS);
    db.prepare(`
        INSERT INTO demo_wallet_transactions (
            public_id,
            idempotency_key,
            kind,
            to_user_id,
            amount_cents,
            status
        )
        VALUES (?, ?, 'opening_credit', ?, ?, 'COMPLETED')
    `).run(publicId, `opening:${userId}`, userId, OPENING_CENTS);

    return {
        granted: true,
        balanceCents: OPENING_CENTS,
        transactionId: publicId
    };
}

function registerUserWithCredit({ username, passwordHash }) {
    return db.transaction(() => {
        const result = db.prepare(`
            INSERT INTO users (username, password_hash)
            VALUES (?, ?)
        `).run(username, passwordHash);
        const userId = Number(result.lastInsertRowid);
        const credit = grantOpeningCredit(userId);

        if (!credit.granted || credit.balanceCents !== OPENING_CENTS) {
            throw new Error("OPENING_CREDIT_FAILED");
        }

        return {
            id: userId,
            username,
            balanceCents: credit.balanceCents,
            transactionId: credit.transactionId
        };
    })();
}

function applyTransfer({ fromUserId, toUserId, amountCents, idempotencyKey, groupId }) {
    if (!Number.isInteger(fromUserId) || !Number.isInteger(toUserId)) {
        throw new Error("USER");
    }

    if (fromUserId === toUserId) {
        throw new Error("SELF");
    }

    if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_CENTS) {
        throw new Error("AMOUNT");
    }

    const storedKey = String(idempotencyKey || "");
    if (!storedKey) {
        throw new Error("IDEMPOTENCY");
    }

    const prior = db.prepare(`
        SELECT *
        FROM demo_wallet_transactions
        WHERE idempotency_key = ?
    `).get(storedKey);

    if (prior) {
        if (
            prior.from_user_id !== fromUserId ||
            prior.to_user_id !== toUserId ||
            prior.amount_cents !== amountCents
        ) {
            throw new Error("IDEMPOTENCY_CONFLICT");
        }

        return { already: true, receipt: receiptFromRow(prior) };
    }

    const fromUser = db.prepare(`
        SELECT id, username FROM users WHERE id = ?
    `).get(fromUserId);
    const toUser = db.prepare(`
        SELECT id, username FROM users WHERE id = ?
    `).get(toUserId);

    if (!fromUser || !toUser) {
        throw new Error("USER");
    }

    const payerWallet = db.prepare(`
        SELECT user_id FROM demo_wallets WHERE user_id = ?
    `).get(fromUserId);

    if (!payerWallet) {
        throw new Error("INSUFFICIENT");
    }

    const debit = db.prepare(`
        UPDATE demo_wallets
        SET balance_cents = balance_cents - ?
        WHERE user_id = ? AND balance_cents >= ?
    `).run(amountCents, fromUserId, amountCents);

    if (debit.changes !== 1) {
        throw new Error("INSUFFICIENT");
    }

    const recipientWallet = db.prepare(`
        SELECT user_id FROM demo_wallets WHERE user_id = ?
    `).get(toUserId);

    if (!recipientWallet) {
        db.prepare(`
            INSERT INTO demo_wallets (user_id, balance_cents)
            VALUES (?, 0)
        `).run(toUserId);
    }

    const credit = db.prepare(`
        UPDATE demo_wallets
        SET balance_cents = balance_cents + ?
        WHERE user_id = ?
    `).run(amountCents, toUserId);

    if (credit.changes !== 1) {
        throw new Error("CREDIT_FAILED");
    }

    const publicId = newPublicId();
    db.prepare(`
        INSERT INTO demo_wallet_transactions (
            public_id,
            idempotency_key,
            kind,
            from_user_id,
            to_user_id,
            amount_cents,
            status,
            group_id
        )
        VALUES (?, ?, 'transfer', ?, ?, ?, 'COMPLETED', ?)
    `).run(publicId, storedKey, fromUserId, toUserId, amountCents, groupId || null);

    const row = db.prepare(`
        SELECT * FROM demo_wallet_transactions WHERE public_id = ?
    `).get(publicId);

    return {
        already: false,
        receipt: receiptFromRow(row, {
            fromUsername: fromUser.username,
            toUsername: toUser.username
        })
    };
}

function transferDemoCredits(input, extraStep) {
    const work = () => {
        const result = applyTransfer(input);
        if (!result.already && typeof extraStep === "function") {
            extraStep(result);
        }
        return result;
    };

    if (db.inTransaction) {
        return work();
    }

    return db.transaction(work)();
}

function listTransactions(userId, limit = 50) {
    const size = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 50) : 50;
    return db.prepare(`
        SELECT t.*, sender.username AS from_username, recipient.username AS to_username
        FROM demo_wallet_transactions t
        LEFT JOIN users sender ON sender.id = t.from_user_id
        LEFT JOIN users recipient ON recipient.id = t.to_user_id
        WHERE t.from_user_id = ? OR t.to_user_id = ?
        ORDER BY t.id DESC
        LIMIT ?
    `).all(userId, userId, size).map(row => receiptFromRow(row, {
        fromUsername: row.from_username,
        toUsername: row.to_username
    }));
}

function walletView(userId) {
    const opening = openingCredit(userId);
    return {
        success: true,
        balanceCents: readBalance(userId),
        openingCreditCents: opening ? opening.amount_cents : 0,
        currency: CURRENCY,
        notice: NOTICE,
        transactions: listTransactions(userId)
    };
}

function publicWalletError(error) {
    if (error.message === "INSUFFICIENT") {
        return { status: 409, message: "The demo wallet does not have enough Demo USD. Nothing was transferred." };
    }
    if (error.message === "SELF") {
        return { status: 400, message: "A demo wallet cannot pay itself." };
    }
    if (error.message === "USER") {
        return { status: 404, message: "That demo wallet recipient was not found." };
    }
    if (error.message === "AMOUNT") {
        return { status: 400, message: "Enter a demo amount in cents." };
    }
    if (error.message === "IDEMPOTENCY" || error.message === "IDEMPOTENCY_CONFLICT") {
        return { status: 409, message: "This demo payment does not match the earlier request. Nothing was transferred." };
    }
    return null;
}

module.exports = {
    OPENING_CENTS,
    CURRENCY,
    NOTICE,
    formatDemoUsd,
    normalizeIdempotencyKey,
    readBalance,
    grantOpeningCredit,
    registerUserWithCredit,
    transferDemoCredits,
    listTransactions,
    walletView,
    publicWalletError
};
