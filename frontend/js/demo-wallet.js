(function initDemoWallet() {
    const panel = document.getElementById("demoWalletPanel");
    if (!panel) return;

    const balance = document.getElementById("demoWalletBalance");
    const opening = document.getElementById("demoWalletOpening");
    const history = document.getElementById("demoWalletHistory");
    const message = document.getElementById("demoPayMessage");
    const form = document.getElementById("demoPayForm");
    const NOTICE = "Demo USD – No real monetary value";

    function money(cents) {
        const amount = Number(cents) || 0;
        const sign = amount < 0 ? "-" : "";
        const absolute = Math.abs(amount);
        return `${sign}$${Math.floor(absolute / 100).toLocaleString("en-US")}.${String(absolute % 100).padStart(2, "0")}`;
    }

    function centsFromInput(value) {
        const match = String(value || "").trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
        if (!match) return null;
        return (Number(match[1]) * 100) + Number((match[2] || "").padEnd(2, "0"));
    }

    async function request(url, options) {
        const response = await fetch(url, {
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            ...options
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success === false) {
            throw new Error(data.message || "The demo wallet could not be loaded.");
        }
        return data;
    }

    function renderHistory(transactions) {
        history.replaceChildren();
        if (!transactions.length) {
            const empty = document.createElement("li");
            empty.textContent = "No Demo USD transactions yet.";
            history.appendChild(empty);
            return;
        }

        transactions.forEach(item => {
            const line = document.createElement("li");
            const direction = item.kind === "opening_credit"
                ? "Starting credit"
                : item.fromUsername
                    ? `${item.fromUsername} to ${item.toUsername}`
                    : "Transfer";
            line.textContent = `${formatDemoUsd(item.amountCents)} · ${direction} · ${item.status} · ${NOTICE}`;
            history.appendChild(line);
        });
    }

    async function loadWallet() {
        const data = await request("/api/wallet");
        balance.textContent = formatDemoUsd(data.balanceCents);
        opening.textContent = data.openingCreditCents
            ? `Starting credit: ${formatDemoUsd(data.openingCreditCents)}. ${NOTICE}`
            : NOTICE;
        renderHistory(data.transactions || []);
    }

    form.addEventListener("submit", async event => {
        event.preventDefault();
        const username = form.username.value.trim();
        const amountCents = centsFromInput(form.amount.value);
        if (!form.dataset.idempotencyKey) {
            form.dataset.idempotencyKey = crypto.randomUUID();
        }

        message.textContent = "Recording the demo payment...";
        if (amountCents === null || amountCents <= 0) {
            message.textContent = "Enter a demo amount such as 12.50. Nothing was transferred.";
            form.dataset.idempotencyKey = "";
            return;
        }

        try {
            const result = await request("/api/wallet/transfers", {
                method: "POST",
                body: JSON.stringify({
                    username,
                    amountCents,
                    idempotencyKey: form.dataset.idempotencyKey
                })
            });
            message.textContent = `${result.message} Receipt ${result.receipt.id}. ${NOTICE}`;
            form.reset();
            form.dataset.idempotencyKey = "";
            await loadWallet();
        } catch (error) {
            message.textContent = error.message;
            form.dataset.idempotencyKey = "";
        }
    });

    loadWallet().catch(error => {
        balance.textContent = "Demo wallet unavailable";
        message.textContent = error.message;
    });
})();
