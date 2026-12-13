// ==========================================
// SPLITSMART AI - SETTLEMENT & PAYPAL SANDBOX
// ==========================================

const groupSelect = document.getElementById("settlementGroupSelect");
const statusElement = document.getElementById("settlementStatus");
const refreshBtn = document.getElementById("refreshSettlementsBtn");

const balancesList = document.getElementById("balancesList");
const suggestionsList = document.getElementById("suggestionsList");
const historyList = document.getElementById("historyList");

const memberCount = document.getElementById("memberCount");
const outstandingTotal = document.getElementById("outstandingTotal");
const suggestionCount = document.getElementById("suggestionCount");
const paypalGatewayStatus = document.getElementById("paypalGatewayStatus");

let paypalConfig = {
    enabled: false,
    clientId: null,
    mode: "sandbox",
    currency: "Demo USD"
};

// ==========================================
// FORMATTING HELPERS
// ==========================================

function formatMoney(cents) {
    return formatDemoUsd(cents);
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

// ==========================================
// API HELPER
// ==========================================

async function settlementRequest(url, options = {}) {
    const defaultHeaders = {
        "Accept": "application/json"
    };

    if (options.body && typeof options.body === "string") {
        defaultHeaders["Content-Type"] = "application/json";
    }

    const response = await fetch(url, {
        method: options.method || "GET",
        credentials: "include",
        headers: {
            ...defaultHeaders,
            ...options.headers
        },
        body: options.body
    });

    const data = await response.json();

    if (!response.ok || data.success === false) {
        const error = new Error(data.message || "Request failed.");
        error.code = data.code || "";
        error.needsApproval = data.needsApproval === true;
        throw error;
    }

    return data;
}

// ==========================================
// PAYPAL CONFIGURATION CHECK
// ==========================================

async function checkPaypalConfig() {
    if (paypalGatewayStatus) {
        paypalGatewayStatus.textContent = "Demo USD – No real monetary value";
    }
}

// ==========================================
// LOAD GROUPS
// ==========================================

async function loadSettlementGroups() {
    try {
        if (statusElement) statusElement.textContent = "Loading groups...";

        const data = await settlementRequest("/api/groups");

        if (!Array.isArray(data.groups)) {
            throw new Error("Invalid group list received.");
        }

        groupSelect.innerHTML = "";

        if (data.groups.length === 0) {
            groupSelect.innerHTML = '<option value="">No groups found</option>';
            showEmptyState();
            if (statusElement) statusElement.textContent = "Create an expense group first.";
            return;
        }

        data.groups.forEach(group => {
            const option = document.createElement("option");
            option.value = group.id;
            option.textContent = group.name;
            groupSelect.appendChild(option);
        });

        // Check if group ID passed in URL
        const urlParams = new URLSearchParams(window.location.search);
        const queryGroupId = urlParams.get("group");

        if (queryGroupId && data.groups.some(g => String(g.id) === String(queryGroupId))) {
            groupSelect.value = queryGroupId;
        } else {
            groupSelect.value = String(data.groups[0].id);
        }

        await loadSettlementData(groupSelect.value);

    } catch (error) {
        console.error("Settlement group loading error:", error);
        if (statusElement) {
            statusElement.textContent = error.message || "Could not load groups.";
        }
        showEmptyState();
    }
}

// ==========================================
// EMPTY STATES
// ==========================================

function showEmptyState() {
    if (balancesList) {
        balancesList.innerHTML = '<div class="empty-state">No group balances available.</div>';
    }
    if (suggestionsList) {
        suggestionsList.innerHTML = '<div class="empty-state">No settlement suggestions available.</div>';
    }
    renderHistory([]);

    if (memberCount) memberCount.textContent = "0";
    if (outstandingTotal) outstandingTotal.textContent = formatMoney(0);
    if (suggestionCount) suggestionCount.textContent = "0";
}

// ==========================================
// LOAD SELECTED GROUP DATA
// ==========================================

async function loadSettlementData(groupId) {
    if (!groupId) {
        showEmptyState();
        if (statusElement) statusElement.textContent = "Select a group.";
        return;
    }

    try {
        if (statusElement) statusElement.textContent = "Calculating balances & settlements...";

        balancesList.innerHTML = '<div class="empty-state">Loading balances...</div>';
        suggestionsList.innerHTML = '<div class="empty-state">Calculating optimal settlements...</div>';
        if (settlementHistoryGrid) {
            window.ssGrid.setRows(settlementHistoryGrid, []);
        }

        const [balanceData, settlementData, historyData] = await Promise.all([
            settlementRequest(`/api/groups/${groupId}/balances`),
            settlementRequest(`/api/groups/${groupId}/settlements`),
            settlementRequest(`/api/groups/${groupId}/settlement-history`)
        ]);

        renderBalances(balanceData.balances || []);
        renderSuggestions(
            settlementData.settlements || [],
            settlementData.myMemberId,
            settlementData.canRecordNote === true
        );
        renderHistory(historyData.history || []);

        if (statusElement) {
            statusElement.textContent = "Balances & settlements synchronized";
        }

    } catch (error) {
        console.error("Settlement data loading error:", error);
        if (statusElement) {
            statusElement.textContent = error.message || "Failed to load settlement data.";
        }
        showEmptyState();
    }
}

// ==========================================
// RENDER BALANCES
// ==========================================

function renderBalances(balances) {
    if (memberCount) memberCount.textContent = balances.length;

    const totalOwed = balances
        .filter(member => Number(member.balance) < 0)
        .reduce((sum, member) => sum + Math.abs(Number(member.balance)), 0);

    if (outstandingTotal) outstandingTotal.textContent = formatMoney(totalOwed);

    if (balances.length === 0) {
        balancesList.innerHTML = '<div class="empty-state">This group has no members.</div>';
        return;
    }

    balancesList.innerHTML = balances.map(member => {
        const balance = Number(member.balance) || 0;
        const totalPaid = Number(member.totalPaid) || 0;
        const totalShare = Number(member.totalShare) || 0;

        let statusBadge = "";
        let amountColor = "var(--text-main)";

        if (balance > 0) {
            statusBadge = '<span class="settlement-status" style="background: #ecfdf5; color: #047857;">Should Receive</span>';
            amountColor = "#059669";
        } else if (balance < 0) {
            statusBadge = '<span class="settlement-status" style="background: #fef2f2; color: #b91c1c;">Needs to Pay</span>';
            amountColor = "#dc2626";
        } else {
            statusBadge = '<span class="settlement-status" style="background: #f1f5f9; color: #475569;">Settled</span>';
            amountColor = "#64748b";
        }

        return `
            <div class="settlement-item">
                <div style="flex: 1; min-width: 180px;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <strong>${escapeHTML(member.name)}</strong>
                        ${statusBadge}
                    </div>
                    <p style="margin-top: 4px; font-size: 11.5px; color: var(--text-muted);">
                        Paid: <strong>${formatMoney(totalPaid)}</strong> &bull; Fair share: <strong>${formatMoney(totalShare)}</strong>
                    </p>
                </div>

                <div style="text-align: right;">
                    <span class="settlement-amount" style="color: ${amountColor};">
                        ${balance > 0 ? "+" : ""}${formatMoney(balance)}
                    </span>
                    <small style="display: block; font-size: 11px; color: var(--text-muted);">Net Position</small>
                </div>
            </div>
        `;
    }).join("");
}

// ==========================================
// RENDER SETTLEMENT SUGGESTIONS
// ==========================================

function renderSuggestions(settlements, myMemberId, canRecordNote) {
    if (suggestionCount) suggestionCount.textContent = settlements.length;

    if (settlements.length === 0) {
        suggestionsList.innerHTML = `
            <div class="empty-state" style="padding: 24px; text-align: center;">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2" style="margin-bottom: 8px;">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                    <polyline points="22 4 12 14.01 9 11.01"/>
                </svg>
                <strong style="display: block; color: var(--text-main); font-size: 14px;">Group is completely balanced!</strong>
                <span style="color: var(--text-muted); font-size: 12px;">All member expenses and shares are settled. No transfers required.</span>
            </div>
        `;
        return;
    }

    suggestionsList.innerHTML = settlements.map(settlement => {
        const canPay = Number(myMemberId) === Number(settlement.fromId);
        const payControl = canPay
            ? `<button type="button" class="button button-primary btn-demo-pay"
                        data-from-id="${settlement.fromId}"
                        data-to-id="${settlement.toId}"
                        data-from-name="${escapeHTML(settlement.from)}"
                        data-to-name="${escapeHTML(settlement.to)}"
                        data-amount-cents="${settlement.amountCents}">
                        Confirm Demo Payment
                    </button>`
            : `<span class="section-subtitle">Waiting for ${escapeHTML(settlement.from)} to pay</span>`;
        const noteControl = canRecordNote
            ? `<button type="button" class="button button-soft btn-record-note"
                        data-from-id="${settlement.fromId}"
                        data-to-id="${settlement.toId}"
                        data-from-name="${escapeHTML(settlement.from)}"
                        data-to-name="${escapeHTML(settlement.to)}"
                        data-amount-cents="${settlement.amountCents}"
                        title="Record an unpaid note. This does not move money.">
                        Record Note
                    </button>`
            : "";

        return `
            <div class="settlement-item settlement-transfer">
                <div class="settlement-party">
                    <small>Pays</small>
                    <strong>${escapeHTML(settlement.from)}</strong>
                </div>
                <span class="settlement-arrow" aria-hidden="true">→</span>
                <div class="settlement-party">
                    <small>Receives</small>
                    <strong>${escapeHTML(settlement.to)}</strong>
                </div>
                <strong class="settlement-amount">${formatMoney(settlement.amountCents)}</strong>
                <div class="settlement-actions">
                    ${payControl}
                    ${noteControl}
                </div>
            </div>
        `;
    }).join("");

    attachSuggestionListeners();
}

// ==========================================
// SETTLEMENT ACTION HANDLERS
// ==========================================

function attachSuggestionListeners() {
    document.querySelectorAll(".btn-demo-pay").forEach(button => {
        button.addEventListener("click", async () => {
            const fromId = Number(button.dataset.fromId);
            const toId = Number(button.dataset.toId);
            const groupId = Number(groupSelect.value);
            if (!button.dataset.idempotencyKey) {
                button.dataset.idempotencyKey = crypto.randomUUID();
            }

            button.disabled = true;
            if (statusElement) {
                statusElement.textContent = "Recording the Demo USD payment...";
            }

            try {
                const result = await settlementRequest(
                    `/api/groups/${groupId}/demo-payments`,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            fromId,
                            toId,
                            idempotencyKey: button.dataset.idempotencyKey
                        })
                    }
                );
                if (statusElement) {
                    statusElement.textContent = result.message || "Demo payment recorded. Demo USD – No real monetary value.";
                }
                button.dataset.idempotencyKey = "";
                await loadSettlementData(groupId);
            } catch (error) {
                button.disabled = false;
                button.dataset.idempotencyKey = "";
                if (statusElement) {
                    statusElement.textContent = error.message || "The demo payment was not recorded. The settlement is still unpaid.";
                }
            }
        });
    });

    // Record Offline Note Button
    document.querySelectorAll(".btn-record-note").forEach(button => {
        button.addEventListener("click", async () => {
            const fromId = Number(button.dataset.fromId);
            const toId = Number(button.dataset.toId);
            const fromName = button.dataset.fromName;
            const toName = button.dataset.toName;
            const amountCents = Number(button.dataset.amountCents);
            const groupId = Number(groupSelect.value);

            const confirmNote = confirm(
                `Record an offline payment note?\n\n` +
                `Payer: ${fromName}\n` +
                `Payee: ${toName}\n` +
                `Amount: ${formatMoney(amountCents)}\n\n` +
                `Note: This records an unpaid note. Demo balances do not change. Demo USD has no real monetary value.`
            );

            if (!confirmNote) return;

            await recordOfflineNote(groupId, fromId, toId, amountCents, fromName, toName);
        });
    });
}

async function recordOfflineNote(groupId, fromId, toId, amountCents, fromName, toName) {
    try {
        if (statusElement) statusElement.textContent = "Recording settlement note...";

        const data = await settlementRequest(`/api/groups/${groupId}/settlements/record`, {
            method: "POST",
            body: JSON.stringify({ fromId, toId, amountCents })
        });

        alert(data.message || `Unpaid note saved for ${fromName} and ${toName}. Balances are unchanged.`);
        await loadSettlementData(groupId);

    } catch (error) {
        console.error("Record settlement error:", error);
        alert(`Could not record settlement note: ${error.message}`);
        if (statusElement) statusElement.textContent = "Failed to record note.";
    }
}

// ==========================================
// RENDER SETTLEMENT HISTORY
// ==========================================

let settlementHistoryGrid = null;

function renderHistory(history) {
    const rows = (history || []).map(record => ({
        from: record.from,
        to: record.to,
        amountCents: Number(record.amountCents) || 0,
        status: String(record.status || "").toLowerCase() === "paid" ? "Demo USD paid" : "Unpaid note",
        createdAt: record.createdAt || ""
    }));

    if (window.ssGrid && window.ssGrid.communityReady() && historyList) {
        if (!settlementHistoryGrid) {
            settlementHistoryGrid = window.ssGrid.createGrid(historyList, {
                overlayNoRowsTemplate: '<span style="padding:12px;">No settlement transactions recorded for this group yet.</span>',
                columnDefs: [
                    { field: "from", headerName: "Pays", flex: 1 },
                    { field: "to", headerName: "Receives", flex: 1 },
                    {
                        field: "amountCents",
                        headerName: "Amount",
                        flex: 1,
                        filter: "agNumberColumnFilter",
                        valueFormatter: params => formatMoney(params.value)
                    },
                    { field: "status", headerName: "Status", flex: 1 },
                    {
                        field: "createdAt",
                        headerName: "Date",
                        flex: 1,
                        valueFormatter: params => window.ssGrid.formatDate(params.value)
                    }
                ]
            });
        }
        if (settlementHistoryGrid) {
            window.ssGrid.setRows(settlementHistoryGrid, rows);
            return;
        }
    }

    if (!historyList) return;
    historyList.replaceChildren();
    if (!rows.length) {
        historyList.textContent = "No settlement transactions recorded for this group yet.";
        return;
    }
    rows.forEach(record => {
        const item = document.createElement("p");
        item.textContent = `${record.from} pays ${record.to} ${formatMoney(record.amountCents)} · ${record.status}`;
        historyList.appendChild(item);
    });
}

// ==========================================
// EVENT LISTENERS & INITIALIZATION
// ==========================================

groupSelect.addEventListener("change", () => {
    loadSettlementData(groupSelect.value);
});

if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
        loadSettlementData(groupSelect.value);
    });
}

document.addEventListener("DOMContentLoaded", async () => {
    await checkPaypalConfig();
    await loadSettlementGroups();
});
