(function initPaypalSdk(root, factory) {
    const api = factory();

    if (typeof module === "object" && module.exports) {
        module.exports = api;
    }

    root.paypalClientId = api.paypalClientId;
    root.paypalSdkUrl = api.paypalSdkUrl;
    root.loadPaypalSdk = api.loadPaypalSdk;
    root.explainPaypalSdkResponse = api.explainPaypalSdkResponse;
    root.paypalSdkFailureMessage = api.paypalSdkFailureMessage;
    root.paypalSdkBlocksCheckout = api.paypalSdkBlocksCheckout;
    root.paypalSdkDiagnostic = api.paypalSdkDiagnostic;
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

    function paypalClientIdShape(value) {
        const clientId = paypalClientId(value);

        if (!clientId) {
            return "empty";
        }

        return /^[A-Za-z0-9_-]+$/.test(clientId) ? "standard" : "unexpected";
    }

    function paypalSdkUrl(value) {
        const clientId = paypalClientId(value);

        if (!clientId) {
            return "";
        }

        return `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture`;
    }

    function redactPaypalText(text, clientId) {
        let redacted = String(text || "");
        const secret = paypalClientId(clientId);

        [secret, secret ? encodeURIComponent(secret) : ""].filter(Boolean).forEach(value => {
            redacted = redacted.split(value).join("[client-id]");
        });

        return redacted.replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[redacted]");
    }

    function explainPaypalSdkResponse(status, body, clientId) {
        const raw = String(body || "");
        const match = raw.match(/SDK Validation error: '([^']*)'/);
        const rawDetail = match ? match[1] : "";
        let reason = "load-failed";

        if (/not recognized/i.test(rawDetail)) {
            reason = "client-id-not-recognized";
        } else if (/Invalid query value for client-id/i.test(rawDetail)) {
            reason = "client-id-invalid";
        } else if (Number(status) === 200 && !/SDK Validation error/i.test(raw)) {
            reason = "accepted";
        } else if (!Number(status)) {
            reason = "unreachable";
        }

        return {
            accepted: reason === "accepted",
            status: Number(status) || 0,
            reason,
            detail: redactPaypalText(rawDetail, clientId)
        };
    }

    function paypalSdkBlocksCheckout(reason) {
        return reason === "invalid_credentials" ||
            reason === "unreachable" ||
            reason === "client-id-not-recognized" ||
            reason === "client-id-invalid";
    }

    function paypalSdkFailureMessage(reason) {
        if (reason === "invalid_credentials") {
            return "Could not load PayPal Sandbox. PayPal Sandbox rejected the credentials. The settlement is still unpaid.";
        }

        if (reason === "client-id-not-recognized") {
            return "Could not load PayPal Sandbox. PayPal did not recognize the Sandbox client ID. The settlement is still unpaid.";
        }

        if (reason === "client-id-invalid") {
            return "Could not load PayPal Sandbox. PayPal rejected the Sandbox client ID. The settlement is still unpaid.";
        }

        if (reason === "not_configured" || reason === "not-configured") {
            return "PayPal Sandbox is not configured. The settlement is still unpaid.";
        }

        if (reason === "unreachable") {
            return "Could not load PayPal Sandbox. PayPal Sandbox could not be reached. The settlement is still unpaid.";
        }

        return "Could not load PayPal Sandbox. The settlement is still unpaid.";
    }

    function paypalSdkDiagnostic(explanation, clientId) {
        return {
            status: Number(explanation?.status) || 0,
            reason: explanation?.reason || "load-failed",
            clientIdLength: paypalClientId(clientId).length,
            clientIdShape: paypalClientIdShape(clientId)
        };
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
                const clientId = paypalClientId(value);
                const diagnostic = paypalSdkDiagnostic({
                    status: 0,
                    reason: "script-error"
                }, clientId);

                window.__splitsmartPaypalSdk = null;
                script.remove();
                console.error("PayPal Sandbox SDK failed", diagnostic);
                reject(new Error(paypalSdkFailureMessage("script-error")));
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
        paypalClientIdShape,
        paypalSdkUrl,
        explainPaypalSdkResponse,
        paypalSdkBlocksCheckout,
        paypalSdkFailureMessage,
        paypalSdkDiagnostic,
        loadPaypalSdk
    };
});
