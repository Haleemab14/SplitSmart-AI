(function initDemoMoney(root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }

    root.formatDemoUsd = api.formatDemoUsd;
})(typeof window !== "undefined" ? window : globalThis, function demoMoneyFactory() {
    function formatDemoUsd(cents) {
        const amount = Number(cents);
        const safe = Number.isFinite(amount) ? Math.trunc(amount) : 0;
        const sign = safe < 0 ? "-" : "";
        const absolute = Math.abs(safe);
        return `${sign}$${Math.floor(absolute / 100).toLocaleString("en-US")}.${String(absolute % 100).padStart(2, "0")} Demo USD`;
    }

    return { formatDemoUsd };
});
