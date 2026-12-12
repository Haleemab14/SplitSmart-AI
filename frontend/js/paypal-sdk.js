(function initPaypalSdk(root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }

    root.paypalSdkUrl = api.paypalSdkUrl;
    root.loadPaypalSdk = api.loadPaypalSdk;
})(typeof window !== "undefined" ? window : globalThis, function paypalSdkFactory() {
    const LOAD_ERROR = "Could not load PayPal Sandbox.";

    function paypalClientId(value) {
        let clientId = String(value || "").replace(/^\uFEFF/, "").trim();

        if (
            (clientId.startsWith("\"") && clientId.endsWith("\"")) ||
            (clientId.startsWith("'") && clientId.endsWith("'"))
        ) {
            clientId = clientId.slice(1, -1).trim();
        }

        return /\s/.test(clientId) ? "" : clientId;
    }

    function paypalSdkUrl(value) {
        const clientId = paypalClientId(value);

        if (!clientId) {
            return "";
        }

        return `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture`;
    }

    function loadPaypalSdk(value) {
        const url = paypalSdkUrl(value);

        if (!url) {
            return Promise.reject(new Error("PayPal Sandbox is not configured."));
        }

        if (typeof window === "undefined") {
            return Promise.reject(new Error(LOAD_ERROR));
        }

        if (window.paypal?.Buttons) {
            return Promise.resolve();
        }

        if (window.__splitsmartPaypalSdk) {
            return window.__splitsmartPaypalSdk;
        }

        window.__splitsmartPaypalSdk = new Promise((resolve, reject) => {
            const existing = document.querySelector("script[data-splitsmart-paypal-sdk='true']");
            const script = existing || document.createElement("script");

            script.onload = () => {
                if (window.paypal?.Buttons) {
                    resolve();
                    return;
                }

                window.__splitsmartPaypalSdk = null;
                reject(new Error("PayPal Sandbox checkout did not load."));
            };
            script.onerror = () => {
                window.__splitsmartPaypalSdk = null;
                script.remove();
                reject(new Error(LOAD_ERROR));
            };

            if (!existing) {
                script.src = url;
                script.async = true;
                script.dataset.splitsmartPaypalSdk = "true";
                document.head.appendChild(script);
            }
        });

        return window.__splitsmartPaypalSdk;
    }

    return {
        paypalClientId,
        paypalSdkUrl,
        loadPaypalSdk
    };
});
