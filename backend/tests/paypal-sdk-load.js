const { paypalClientId, paypalEnabled } = require("../services/paypalService");
const { paypalSdkUrl } = require("../../frontend/js/paypal-sdk");

const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

const original = {
    mode: process.env.PAYPAL_MODE,
    clientId: process.env.PAYPAL_CLIENT_ID,
    clientSecret: process.env.PAYPAL_CLIENT_SECRET
};

function usePaypalEnv({ mode = "sandbox", clientId = "", clientSecret = "" }) {
    process.env.PAYPAL_MODE = mode;
    process.env.PAYPAL_CLIENT_ID = clientId;
    process.env.PAYPAL_CLIENT_SECRET = clientSecret;
}

function restorePaypalEnv() {
    if (original.mode === undefined) delete process.env.PAYPAL_MODE;
    else process.env.PAYPAL_MODE = original.mode;
    if (original.clientId === undefined) delete process.env.PAYPAL_CLIENT_ID;
    else process.env.PAYPAL_CLIENT_ID = original.clientId;
    if (original.clientSecret === undefined) delete process.env.PAYPAL_CLIENT_SECRET;
    else process.env.PAYPAL_CLIENT_SECRET = original.clientSecret;
}

const cleanUrl = "https://www.paypal.com/sdk/js?client-id=sandbox-client-id&currency=USD&intent=capture";

try {
    usePaypalEnv({
        clientId: " sandbox-client-id \n",
        clientSecret: "\"sandbox-client-secret\"\n"
    });

    const clientId = paypalClientId();
    check(
        "a pasted client id drops surrounding space, newlines, and quotes",
        clientId === "sandbox-client-id" && paypalEnabled()
    );
    check(
        "the config value is safe to place in the Sandbox SDK URL",
        paypalSdkUrl(clientId) === cleanUrl &&
        !paypalSdkUrl(clientId).includes("sandbox-client-secret") &&
        !paypalSdkUrl(" sandbox-client-id \n").includes("%0A") &&
        !paypalSdkUrl(" sandbox-client-id \n").includes("\n")
    );

    usePaypalEnv({
        clientId: "sandbox client",
        clientSecret: "sandbox-client-secret"
    });
    check(
        "a client id that still contains whitespace is not sent to the browser",
        paypalClientId() === "" &&
        paypalEnabled() === false &&
        paypalSdkUrl("sandbox client") === ""
    );

    usePaypalEnv({ mode: "live", clientId: "sandbox-client-id", clientSecret: "sandbox-client-secret" });
    check(
        "live mode does not enable PayPal",
        paypalEnabled() === false
    );

    const failed = checks.filter(item => !item.ok);
    console.log(`${checks.length - failed.length}/${checks.length} passed`);
    if (failed.length) process.exitCode = 1;
} finally {
    restorePaypalEnv();
}
