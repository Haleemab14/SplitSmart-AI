const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

function read(relativePath) {
    return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const active = [
    "backend/server.js",
    "backend/routes/payments.js",
    "backend/routes/assistantRoutes.js",
    "backend/services/finnyTools.js",
    "frontend/dashboard.html",
    "frontend/settlement.html",
    "frontend/expenses.html",
    "frontend/receipt.html",
    "frontend/challan.html",
    "frontend/js/settlement.js",
    "frontend/js/challan.js",
    "frontend/js/assistant.js"
].map(read).join("\n");

check(
    "active pages do not load the PayPal JavaScript SDK",
    !active.includes("paypal-sdk.js") && !active.includes("loadPaypalSdk")
);
check(
    "active payment routes do not create or capture PayPal orders",
    !active.includes("/paypal/orders") &&
    !active.includes("paypalService") &&
    !active.includes("paypalCheckout") &&
    active.includes("/demo-payments")
);
check(
    "the PayPal SDK and checkout modules are no longer in the project",
    !fs.existsSync(path.join(root, "frontend/js/paypal-sdk.js")) &&
    !fs.existsSync(path.join(root, "backend/services/paypalService.js")) &&
    !fs.existsSync(path.join(root, "backend/services/paypalCheckout.js"))
);

const failed = checks.filter(item => !item.ok);
if (failed.length) {
    console.error(`${failed.length} PayPal removal check(s) failed`);
    process.exit(1);
}
console.log(`${checks.length} PayPal removal checks passed`);
