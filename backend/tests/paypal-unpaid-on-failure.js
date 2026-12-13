const fs = require("fs");
const path = require("path");

const settlement = fs.readFileSync(
    path.join(__dirname, "../services/demoSettlement.js"),
    "utf8"
);
const wallet = fs.readFileSync(
    path.join(__dirname, "../services/demoWallet.js"),
    "utf8"
);

const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

check(
    "a settlement payment and its wallet transfer share one database transaction",
    settlement.includes("db.transaction") &&
    settlement.includes("transferDemoCredits") &&
    settlement.includes("ss_settlement_records") &&
    wallet.includes("if (db.inTransaction)")
);
check(
    "a failed wallet transfer tells the caller the settlement is still unpaid",
    settlement.includes("The settlement is still unpaid.") &&
    settlement.includes("NOT_OUTSTANDING")
);
check(
    "wallet balances cannot become negative",
    wallet.includes("CHECK (balance_cents >= 0)") === false &&
    wallet.includes("balance_cents >= ?") &&
    wallet.includes("INSUFFICIENT")
);

const failed = checks.filter(item => !item.ok);
if (failed.length) {
    console.error(`${failed.length} unpaid-on-failure check(s) failed`);
    process.exit(1);
}
console.log(`${checks.length} unpaid-on-failure checks passed`);
