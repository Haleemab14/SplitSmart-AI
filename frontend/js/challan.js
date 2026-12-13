(function initChallan() {
    const host = document.getElementById("challanHost");
    const heading = document.getElementById("challanHeading");
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("ref") || "";

    function money(cents) {
        return formatDemoUsd(cents);
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function formatDate(value) {
        if (!value) return "Not available";
        const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
        const date = new Date(normalized);
        if (Number.isNaN(date.getTime())) return value;
        return date.toLocaleDateString("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric"
        });
    }

    function detailRow(label, value) {
        const row = el("tr");
        row.append(el("th", "", label), el("td", "", value));
        return row;
    }

    function showMessage(text) {
        host.replaceChildren(el("p", "debt-empty", text));
    }

    async function api(url, options) {
        const response = await fetch(url, {
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            ...options
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success === false) {
            const error = new Error(data.message || "Could not open this payment request.");
            error.needsApproval = Boolean(data.needsApproval);
            throw error;
        }
        return data;
    }

    async function renderPaypal(view, slot, status) {
        const button = el("button", "button button-primary", "Confirm Demo Payment");
        button.type = "button";
        button.addEventListener("click", async () => {
            button.disabled = true;
            status.textContent = "Recording the Demo USD payment...";
            try {
                const result = await api(`/api/groups/${view.group.id}/demo-payments`, {
                    method: "POST",
                    body: JSON.stringify({
                        fromId: view.payer.memberId,
                        toId: view.recipient.memberId,
                        idempotencyKey: crypto.randomUUID()
                    })
                });
                status.textContent = result.message || "Demo payment recorded. Demo USD – No real monetary value.";
                await load();
            } catch (error) {
                button.disabled = false;
                status.textContent = error.message || "The demo payment was not recorded. This request is still unpaid.";
            }
        });
        slot.replaceChildren(button);
    }

    function render(view) {
        const paid = view.status === "paid";
        const cancelled = view.status === "cancelled";
        const pending = view.status === "pending" || view.status === "open";
        const amountCents = paid ? view.paidAmountCents : view.outstandingCents;
        const currency = view.currency || "USD";
        heading.textContent = paid ? "Payment receipt" : "Payment request";

        const sheet = el("article", "challan-sheet");
        const banner = el("header", "challan-banner");
        const brand = el("div", "challan-brand");
        brand.append(
            el("span", "brand-fish", "SS"),
            el("strong", "", "SplitSmart AI")
        );
        const title = el("div", "challan-title");
        title.appendChild(el("h2", "", paid ? "PAYMENT RECEIPT" : "PAYMENT REQUEST"));
        title.appendChild(el(
            "span",
            `challan-stamp ${paid ? "paid" : cancelled ? "cancelled" : "unpaid"}`,
            paid ? "PAID" : cancelled ? "CANCELLED" : "PENDING"
        ));
        banner.append(brand, title);

        const amount = el("div", "challan-amount");
        amount.append(
            el("span", "", paid ? "Amount paid" : "Amount due"),
            el("strong", "", money(amountCents)),
            el("em", "", currency)
        );

        const table = el("table", "challan-table");
        const body = el("tbody");
        body.append(
            detailRow(paid ? "Receipt number" : "Payment reference", paid ? (view.receiptNumber || view.reference) : view.reference),
            detailRow("Challan number", view.reference),
            detailRow("Date generated", formatDate(view.createdAt)),
            detailRow("Payer", view.payer.name),
            detailRow("Recipient", view.recipient.name),
            detailRow("Group", view.group.name),
            detailRow("Amount", `${money(amountCents)} ${currency}`),
            detailRow("Currency", currency),
            detailRow("Payment status", paid ? "PAID" : cancelled ? "CANCELLED" : "PENDING")
        );
        if (paid) {
            body.append(
                detailRow("Date paid", formatDate(view.paidAt)),
                detailRow("Demo receipt", view.captureId || "Unavailable")
            );
        }
        table.appendChild(body);

        const footer = el("footer", "challan-footer");
        if (paid) {
            footer.append(
                el("p", "", "This receipt is proof of a verified payment. It is not an unpaid payment request."),
                el("p", "", "The amount, people, and demo receipt come from the recorded payment. Demo USD – No real monetary value.")
            );
        } else {
            footer.append(
                el("p", "", "This is a payment request, not proof of payment."),
                el("p", "", "Open this payment request in SplitSmart AI and confirm the Demo USD payment. It stays unpaid until the demo wallet transfer succeeds. Demo USD – No real monetary value.")
            );
        }

        sheet.append(banner, amount, table, footer);

        const screen = el("div", "challan-screen");
        screen.appendChild(sheet);

        if (!paid && view.delivery === "undeliverable") {
            screen.appendChild(el(
                "p",
                "challan-screen-note",
                "This payer has no linked SplitSmart account, so the request cannot be delivered yet."
            ));
        }

        if (!paid && !cancelled && pending && view.outstandingCents === 0) {
            screen.appendChild(el(
                "p",
                "challan-screen-note",
                "This amount is no longer outstanding, so a demo payment is unavailable."
            ));
        }

        const actions = el("div", "challan-actions");
        const print = el("button", "debt-button", "Print");
        print.type = "button";
        print.addEventListener("click", () => window.print());
        const download = el("button", "debt-button", "Download");
        download.type = "button";
        download.addEventListener("click", () => window.print());
        actions.append(print, download);

        if (view.canPay) {
            const pay = el("div", "paypal-checkout");
            const status = el("p", "paypal-checkout-status", "Confirm Demo Payment moves Demo USD. Printing does not mark this request paid. Demo USD – No real monetary value.");
            const slot = el("div", "paypal-button-slot");
            pay.append(status, slot);
            actions.appendChild(pay);
            renderPaypal(view, slot, status).catch(error => {
                status.textContent = error.message;
            });
        }

        screen.appendChild(actions);
        host.replaceChildren(screen);
    }

    async function load() {
        if (!reference) {
            showMessage("This payment request link is missing a reference.");
            return;
        }

        const view = await api(`/api/payment-requests/${encodeURIComponent(reference)}/read`, {
            method: "POST"
        });
        render(view);
    }

    load().catch(error => showMessage(error.message));
}());
