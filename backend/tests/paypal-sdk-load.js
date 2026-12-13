const { paypalClientId, paypalEnabled, sandboxSdkStatus } = require("../services/paypalService");
const {
    paypalSdkUrl,
    explainPaypalSdkResponse,
    paypalSdkFailureMessage,
    paypalSdkDiagnostic
} = require("../../frontend/js/paypal-sdk");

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

const SANDBOX_TOKEN_URL = "https://api-m.sandbox.paypal.com/v1/oauth2/token";

function oauthResponse(status, body) {
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => typeof body === "string" ? body : JSON.stringify(body)
    };
}

function decodedBasicAuth(header) {
    const match = String(header || "").match(/^Basic\s+([A-Za-z0-9+/=]+)$/);
    if (!match) return "";
    return Buffer.from(match[1], "base64").toString("utf8");
}

async function main() {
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

    const fixtureId = "A".repeat(40);
    const fixtureSecret = "B".repeat(40);
    const mismatchedSecret = "C".repeat(40);
    const accessToken = "sandbox-oauth-access-token";
    const tokenUrl = SANDBOX_TOKEN_URL;

    function safeResult(result) {
        return JSON.stringify(result);
    }

    async function authenticate({ clientId: id, clientSecret: secret, status, body, fail }) {
        usePaypalEnv({ clientId: id, clientSecret: secret });
        const captured = {};
        const result = await sandboxSdkStatus(async (url, options = {}) => {
            captured.url = url;
            captured.method = options.method;
            captured.body = options.body;
            captured.authorization = options.headers && options.headers.Authorization;
            captured.contentType = options.headers && options.headers["Content-Type"];
            if (fail) throw new Error("network down");
            if (url !== tokenUrl) throw new Error("wrong-host");
            return oauthResponse(status, body);
        });
        return { result, captured };
    }

    const valid = await authenticate({
        clientId: fixtureId,
        clientSecret: fixtureSecret,
        status: 200,
        body: {
            access_token: accessToken,
            token_type: "Bearer",
            expires_in: 32000
        }
    });
    const validEncoded = Buffer.from(`${fixtureId}:${fixtureSecret}`).toString("base64");
    check(
        "valid Sandbox credentials return only the public client id",
        valid.result.accepted === true &&
        valid.result.reason === "accepted" &&
        valid.result.clientId === fixtureId &&
        valid.result.accessToken === undefined &&
        valid.captured.url === tokenUrl &&
        valid.captured.method === "POST" &&
        valid.captured.body === "grant_type=client_credentials" &&
        valid.captured.contentType === "application/x-www-form-urlencoded" &&
        decodedBasicAuth(valid.captured.authorization) === `${fixtureId}:${fixtureSecret}` &&
        !safeResult(valid.result).includes(fixtureSecret) &&
        !safeResult(valid.result).includes(accessToken) &&
        !safeResult(valid.result).includes(validEncoded) &&
        !safeResult(valid.result).includes("Basic ") &&
        !safeResult(valid.result).includes("Authorization")
    );

    const invalidBody = {
        error: "invalid_client",
        error_description: `Client Authentication failed ${fixtureSecret} ${accessToken}`
    };
    const invalid = await authenticate({
        clientId: fixtureId,
        clientSecret: fixtureSecret,
        status: 401,
        body: invalidBody
    });
    check(
        "invalid Sandbox credentials are rejected without exposing them",
        invalid.result.accepted === false &&
        invalid.result.reason === "invalid_credentials" &&
        invalid.result.clientId === null &&
        invalid.captured.url === tokenUrl &&
        !safeResult(invalid.result).includes(fixtureSecret) &&
        !safeResult(invalid.result).includes(accessToken) &&
        !safeResult(invalid.result).includes("invalid_client") &&
        paypalSdkFailureMessage(invalid.result.reason).includes("still unpaid") &&
        !paypalSdkFailureMessage(invalid.result.reason).includes(fixtureSecret)
    );

    const mismatched = await authenticate({
        clientId: fixtureId,
        clientSecret: mismatchedSecret,
        status: 401,
        body: { error: "invalid_client", error_description: mismatchedSecret }
    });
    check(
        "mismatched Sandbox credentials are not accepted",
        mismatched.result.reason === "invalid_credentials" &&
        mismatched.result.clientId === null &&
        decodedBasicAuth(mismatched.captured.authorization) === `${fixtureId}:${mismatchedSecret}` &&
        decodedBasicAuth(mismatched.captured.authorization) !== `${mismatchedSecret}:${fixtureId}` &&
        !safeResult(mismatched.result).includes(mismatchedSecret) &&
        !safeResult(mismatched.result).includes(fixtureId)
    );

    const liveRejected = await authenticate({
        clientId: fixtureId,
        clientSecret: fixtureSecret,
        status: 401,
        body: { error: "invalid_client", error_description: "Client Authentication failed" }
    });
    check(
        "credentials rejected by the Sandbox token endpoint are not treated as valid",
        liveRejected.result.reason === "invalid_credentials" &&
        liveRejected.result.accepted === false &&
        liveRejected.result.clientId === null &&
        liveRejected.captured.url === tokenUrl &&
        !liveRejected.captured.url.includes("https://api-m.paypal.com/")
    );

    const tokenless = await authenticate({
        clientId: fixtureId,
        clientSecret: fixtureSecret,
        status: 200,
        body: { token_type: "Bearer" }
    });
    check(
        "an OAuth response without an access token is not accepted",
        tokenless.result.reason === "invalid_credentials" &&
        tokenless.result.clientId === null
    );

    const unreachable = await authenticate({
        clientId: fixtureId,
        clientSecret: fixtureSecret,
        fail: true
    });
    check(
        "a network failure does not claim the credentials are invalid",
        unreachable.result.reason === "unreachable" &&
        unreachable.result.accepted === false &&
        unreachable.result.clientId === null &&
        unreachable.captured.url === tokenUrl &&
        !safeResult(unreachable.result).includes(fixtureSecret) &&
        paypalSdkFailureMessage("unreachable").includes("could not be reached") &&
        !paypalSdkFailureMessage("unreachable").includes("rejected the credentials")
    );

    const outage = await authenticate({
        clientId: fixtureId,
        clientSecret: fixtureSecret,
        status: 503,
        body: { error: "service_unavailable", error_description: fixtureSecret }
    });
    check(
        "a PayPal Sandbox outage stays unreachable",
        outage.result.reason === "unreachable" &&
        outage.result.clientId === null &&
        !safeResult(outage.result).includes(fixtureSecret)
    );

    let missingCalled = false;
    usePaypalEnv({ clientId: "", clientSecret: "" });
    const missing = await sandboxSdkStatus(async () => {
        missingCalled = true;
        return oauthResponse(200, { access_token: accessToken });
    });
    usePaypalEnv({ clientId: fixtureId, clientSecret: "" });
    const missingSecret = await sandboxSdkStatus(async () => {
        missingCalled = true;
        return oauthResponse(200, { access_token: accessToken });
    });
    check(
        "missing configuration does not call PayPal or return a client id",
        missingCalled === false &&
        missing.reason === "not_configured" &&
        missing.clientId === null &&
        missingSecret.reason === "not_configured" &&
        missingSecret.clientId === null
    );

    const scriptBody = `throw new Error("SDK Validation error: 'client-id not recognized: ${fixtureId} ${fixtureSecret}'");`;
    const scriptExplanation = explainPaypalSdkResponse(400, scriptBody, fixtureId);
    const scriptDiagnostic = paypalSdkDiagnostic({ status: 0, reason: "script-error" }, fixtureId);
    check(
        "a browser SDK failure stays separate from OAuth and exposes no credentials",
        scriptExplanation.reason === "client-id-not-recognized" &&
        !scriptExplanation.detail.includes(fixtureId) &&
        !scriptExplanation.detail.includes(fixtureSecret) &&
        scriptDiagnostic.reason === "script-error" &&
        scriptDiagnostic.clientIdLength === 40 &&
        !JSON.stringify(scriptDiagnostic).includes(fixtureId) &&
        paypalSdkFailureMessage("script-error") === "Could not load PayPal Sandbox. The settlement is still unpaid." &&
        paypalSdkUrl(fixtureId) === `https://www.paypal.com/sdk/js?client-id=${fixtureId}&currency=USD&intent=capture`
    );

    let liveCalled = false;
    usePaypalEnv({ mode: "live", clientId: fixtureId, clientSecret: fixtureSecret });
    const live = await sandboxSdkStatus(async () => {
        liveCalled = true;
        return oauthResponse(200, { access_token: accessToken });
    });
    check(
        "live mode never calls PayPal and never supplies a client id",
        liveCalled === false &&
        live.reason === "not_configured" &&
        live.clientId === null &&
        live.accepted === false &&
        !safeResult(live).includes(accessToken) &&
        !safeResult(live).includes(fixtureSecret)
    );

    const failed = checks.filter(item => !item.ok);
    console.log(`${checks.length - failed.length}/${checks.length} passed`);
    if (failed.length) process.exitCode = 1;
} finally {
    restorePaypalEnv();
}
}

main();
