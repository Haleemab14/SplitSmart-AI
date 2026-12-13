const express = require("express");
const wallet = require("../services/demoWallet");
const { payGroupSettlement } = require("../services/demoSettlement");

const router = express.Router();

router.get("/wallet", (req, res) => {
    res.json(wallet.walletView(req.user.id));
});

router.get("/wallet/transactions", (req, res) => {
    res.json({
        success: true,
        currency: wallet.CURRENCY,
        notice: wallet.NOTICE,
        transactions: wallet.listTransactions(req.user.id)
    });
});

router.post("/wallet/transfers", (req, res) => {
    const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
    const amountCents = req.body.amountCents;
    const idempotencyKey = wallet.normalizeIdempotencyKey(req.body.idempotencyKey);

    if (!/^[a-zA-Z0-9_]{3,25}$/.test(username)) {
        return res.status(400).json({
            success: false,
            message: "Choose a SplitSmart username to pay."
        });
    }

    if (!idempotencyKey) {
        return res.status(400).json({
            success: false,
            message: "Confirm the demo payment again. Nothing was transferred."
        });
    }

    const db = require("../database/db");
    const recipient = db.prepare(`
        SELECT id FROM users WHERE username = ?
    `).get(username);

    if (!recipient) {
        return res.status(404).json({
            success: false,
            message: "That demo wallet recipient was not found."
        });
    }

    try {
        const moved = wallet.transferDemoCredits({
            fromUserId: req.user.id,
            toUserId: recipient.id,
            amountCents,
            idempotencyKey: `transfer:${req.user.id}:${idempotencyKey}`
        });

        return res.status(200).json({
            success: true,
            already: moved.already,
            message: moved.already
                ? "This demo payment was already recorded. Demo USD has no real monetary value."
                : "Demo payment recorded. Demo USD has no real monetary value.",
            currency: wallet.CURRENCY,
            notice: wallet.NOTICE,
            receipt: moved.receipt,
            balanceCents: wallet.readBalance(req.user.id)
        });
    } catch (error) {
        const known = wallet.publicWalletError(error);
        if (known) {
            return res.status(known.status).json({
                success: false,
                message: known.message
            });
        }

        console.error("Demo wallet transfer error:", error.message);
        return res.status(500).json({
            success: false,
            message: "The demo payment could not be recorded. Nothing was transferred."
        });
    }
});

router.post("/groups/:groupId/demo-payments", (req, res) => {
    const groupId = Number(req.params.groupId);

    try {
        const outcome = payGroupSettlement({
            userId: req.user.id,
            groupId,
            fromId: Number(req.body.fromId),
            toId: Number(req.body.toId),
            idempotencyKey: req.body.idempotencyKey
        });

        return res.status(outcome.status).json(outcome.body);
    } catch (error) {
        console.error("Demo settlement error:", error.message);
        return res.status(500).json({
            success: false,
            message: "The demo payment could not be recorded. The settlement is still unpaid."
        });
    }
});

module.exports = router;
