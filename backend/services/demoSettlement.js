const db = require("../database/db");
const { getGroupLedger } = require("./ledger");
const {
    userCanPayAsPayer,
    ensureOpenRequest,
    recordVerifiedRequestPayment
} = require("./paymentRequests");
const wallet = require("./demoWallet");

function userForMember(groupId, memberId) {
    return db.prepare(`
        SELECT i.user_id AS userId, u.username
        FROM group_member_identity i
        JOIN users u ON u.id = i.user_id
        WHERE i.group_id = ? AND i.member_id = ?
    `).get(groupId, memberId);
}

function memberNames(fromId, toId) {
    return db.prepare(`
        SELECT payer.name AS payer, payee.name AS payee
        FROM members payer, members payee
        WHERE payer.id = ? AND payee.id = ?
    `).get(fromId, toId);
}

function payGroupSettlement({ userId, groupId, fromId, toId, idempotencyKey }) {
    if (!Number.isInteger(groupId) || groupId <= 0 ||
        !Number.isInteger(fromId) || fromId <= 0 ||
        !Number.isInteger(toId) || toId <= 0) {
        return {
            status: 400,
            body: { success: false, message: "This demo payment request is invalid. The settlement is still unpaid." }
        };
    }

    if (fromId === toId) {
        return {
            status: 400,
            body: { success: false, message: "A demo wallet cannot pay itself. The settlement is still unpaid." }
        };
    }

    const clientKey = wallet.normalizeIdempotencyKey(idempotencyKey);
    if (!clientKey) {
        return {
            status: 400,
            body: { success: false, message: "A demo payment needs a new confirmation key. The settlement is still unpaid." }
        };
    }

    if (!userCanPayAsPayer(groupId, userId, fromId)) {
        return {
            status: 403,
            body: { success: false, message: "Only the linked member who owes this amount can pay it. The settlement is still unpaid." }
        };
    }

    const recipient = userForMember(groupId, toId);
    if (!recipient) {
        return {
            status: 409,
            body: { success: false, message: "The recipient needs a linked SplitSmart account. The settlement is still unpaid." }
        };
    }

    try {
        const paid = db.transaction(() => {
            const live = getGroupLedger(groupId).settlements.find(item =>
                item.fromId === fromId && item.toId === toId
            );

            if (!live || !Number.isInteger(live.amountCents) || live.amountCents <= 0) {
                throw new Error("NOT_OUTSTANDING");
            }

            const moved = wallet.transferDemoCredits({
                fromUserId: userId,
                toUserId: recipient.userId,
                amountCents: live.amountCents,
                idempotencyKey: `settlement:${userId}:${clientKey}`,
                groupId
            });

            if (moved.already) {
                return {
                    already: true,
                    amountCents: live.amountCents,
                    receipt: moved.receipt
                };
            }

            const names = memberNames(fromId, toId);
            const inserted = db.prepare(`
                INSERT INTO payments (
                    group_id,
                    payer_id,
                    payee_id,
                    amount_cents,
                    currency,
                    status,
                    demo_transaction_id,
                    paypal_capture_id,
                    updated_at,
                    captured_at
                )
                VALUES (?, ?, ?, ?, 'DEMO', 'COMPLETED', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(
                groupId,
                fromId,
                toId,
                live.amountCents,
                moved.receipt.id,
                moved.receipt.id
            );

            db.prepare(`
                INSERT INTO ss_settlement_records (
                    group_id,
                    from_member_id,
                    to_member_id,
                    amount_cents,
                    status
                )
                VALUES (?, ?, ?, ?, 'paid')
            `).run(groupId, fromId, toId, live.amountCents);

            const openRequest = ensureOpenRequest(
                userId,
                groupId,
                fromId,
                toId,
                live.amountCents
            );

            if (!openRequest) {
                throw new Error("REQUEST_MISSING");
            }

            const requestUpdate = recordVerifiedRequestPayment({
                groupId,
                fromMemberId: fromId,
                toMemberId: toId,
                amountCents: live.amountCents,
                captureId: moved.receipt.id,
                paymentId: Number(inserted.lastInsertRowid)
            });

            if (!requestUpdate || !requestUpdate.receiptNumber) {
                throw new Error("REQUEST_MISSING");
            }

            return {
                already: false,
                amountCents: live.amountCents,
                payer: names?.payer || live.from,
                payee: names?.payee || live.to,
                receipt: moved.receipt,
                paymentRequest: requestUpdate
            };
        })();

        return {
            status: 200,
            body: {
                success: true,
                already: paid.already,
                status: "COMPLETED",
                message: paid.already
                    ? "This demo payment was already recorded. Demo USD has no real monetary value."
                    : "Demo payment recorded. The settlement is paid. Demo USD has no real monetary value.",
                amountCents: paid.amountCents,
                currency: wallet.CURRENCY,
                notice: wallet.NOTICE,
                payer: paid.payer || null,
                payee: paid.payee || null,
                receipt: paid.receipt,
                paymentRequest: paid.paymentRequest || null
            }
        };
    } catch (error) {
        const known = wallet.publicWalletError(error);
        if (known) {
            return {
                status: known.status,
                body: { success: false, message: `${known.message} The settlement is still unpaid.` }
            };
        }

        if (error.message === "NOT_OUTSTANDING") {
            return {
                status: 409,
                body: { success: false, message: "This settlement is not outstanding. It was not paid again." }
            };
        }

        if (error.message === "REQUEST_MISSING") {
            return {
                status: 409,
                body: { success: false, message: "The demo payment could not be tied to the payment request. The settlement is still unpaid." }
            };
        }

        throw error;
    }
}

module.exports = {
    payGroupSettlement
};
