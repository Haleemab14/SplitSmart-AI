const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const dbPath = path.join(os.tmpdir(), `splitsmart-ml-proxy-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "ml-proxy-isolated-test-secret-value";
process.env.NODE_ENV = "test";
delete process.env.ML_SERVICE_URL;

const express = require("express");
const cookieParser = require("cookie-parser");
const db = require("../database/db");
const authRoutes = require("../routes/authRoutes");
const groupRoutes = require("../routes/groupRoutes");
const expenseRoutes = require("../routes/expenseRoutes");
const personalExpenseRoutes = require("../routes/personalExpenseRoutes");
const authenticateUser = require("../middleware/authMiddleware");
const mlRoutes = require("../routes/mlRoutes");

const checks = [];
const errorLogs = [];
const originalError = console.error;
console.error = (...args) => {
    errorLogs.push(args.map(item => String(item)).join(" "));
};

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

function request(server, { method, url, body, cookie }) {
    return new Promise((resolve, reject) => {
        const { port } = server.address();
        const payload = body === undefined ? null : JSON.stringify(body);
        const headers = {};
        if (cookie) headers.cookie = cookie;
        if (payload) {
            headers["content-type"] = "application/json";
            headers["content-length"] = Buffer.byteLength(payload);
        }
        const req = http.request({
            hostname: "127.0.0.1",
            port,
            path: url,
            method,
            headers
        }, res => {
            const chunks = [];
            res.on("data", chunk => chunks.push(chunk));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let parsed = {};
                try {
                    parsed = text ? JSON.parse(text) : {};
                } catch (error) {
                    parsed = { parseError: true, text };
                }
                resolve({
                    status: res.statusCode,
                    body: parsed,
                    headers: res.headers
                });
            });
        });
        req.on("error", reject);
        req.end(payload || undefined);
    });
}

function authCookie(response) {
    const raw = response.headers["set-cookie"] || [];
    const list = Array.isArray(raw) ? raw : [raw];
    const match = list.find(item => String(item).startsWith("authToken="));
    return match ? String(match).split(";")[0] : "";
}

function listen(appOrServer) {
    return new Promise(resolve => {
        const running = appOrServer.listen(0, "127.0.0.1", () => resolve(running));
    });
}

function readBody(req) {
    return new Promise(resolve => {
        const chunks = [];
        req.on("data", chunk => chunks.push(chunk));
        req.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            try {
                resolve(text ? JSON.parse(text) : {});
            } catch (error) {
                resolve({ parseError: true, text });
            }
        });
    });
}

function startFake(responder) {
    const seen = [];
    const server = http.createServer(async (req, res) => {
        const body = await readBody(req);
        seen.push({
            url: req.url,
            body,
            authorization: req.headers.authorization || ""
        });
        responder(req, res, body);
    });
    return listen(server).then(running => ({ server: running, seen }));
}

function validModelPayload(category) {
    return {
        predicted_category: category,
        model_name: "tfidf_linear_svc",
        model_version: "tfidf_linear_svc-seed42-rows8400",
        validation_accuracy: 0.895952380952381,
        validation_macro_f1: 0.8890034835584576,
        validation_weighted_f1: 0.8964084239126536,
        prediction_score: 0.25,
        local_path: "C:\\secret\\category_classifier.joblib"
    };
}

function pythonRequest(port, body) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const req = http.request({
            hostname: "127.0.0.1",
            port,
            path: "/predict",
            method: "POST",
            headers: {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(payload),
                authorization: `Bearer ${process.env.ML_SERVICE_TOKEN}`
            }
        }, res => {
            const chunks = [];
            res.on("data", chunk => chunks.push(chunk));
            res.on("end", () => {
                resolve({
                    status: res.statusCode,
                    body: JSON.parse(Buffer.concat(chunks).toString("utf8"))
                });
            });
        });
        req.on("error", reject);
        req.end(payload);
    });
}

function waitForPython(port) {
    const started = Date.now();
    return new Promise((resolve, reject) => {
        const attempt = () => {
            const req = http.request({
                hostname: "127.0.0.1",
                port,
                path: "/health",
                method: "GET"
            }, res => {
                const chunks = [];
                res.on("data", chunk => chunks.push(chunk));
                res.on("end", () => {
                    try {
                        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                        if (res.statusCode === 200 && body.modelLoaded === true) {
                            resolve(body);
                            return;
                        }
                    } catch (error) {
                        // The process is still starting.
                    }
                    retry();
                });
            });
            req.on("error", retry);
            req.end();
        };
        const retry = () => {
            if (Date.now() - started > 30000) {
                reject(new Error("The Python service did not report a loaded model."));
                return;
            }
            setTimeout(attempt, 250);
        };
        attempt();
    });
}

async function main() {
    const serviceToken = "node-proxy-test-token";
    process.env.ML_SERVICE_TOKEN = serviceToken;

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use("/api/auth", authRoutes);
    app.use("/api", authenticateUser);
    app.use("/api/ai", mlRoutes);
    app.use("/api/groups", groupRoutes);
    app.use("/api/groups", expenseRoutes);
    app.use("/api/personal-expenses", personalExpenseRoutes);
    const server = await listen(app);

    const registered = await request(server, {
        method: "POST",
        url: "/api/auth/register",
        body: {
            username: "mlproxyuser",
            password: "proxy-test-password",
            confirmPassword: "proxy-test-password"
        }
    });
    const cookie = authCookie(registered);
    check("registration creates an authenticated session", registered.status === 201 && Boolean(cookie));

    const anonymous = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        body: {
            description: "PrivateLatteNote",
            amount: 12.5,
            day_of_week: "Monday"
        }
    });
    check("unauthenticated prediction returns 401", anonymous.status === 401 && anonymous.body.success === false);

    delete process.env.ML_SERVICE_URL;
    const missingUrl = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        cookie,
        body: {
            description: "PrivateLatteNote",
            amount: 12.5,
            day_of_week: "Monday"
        }
    });
    check(
        "missing ML_SERVICE_URL returns 503",
        missingUrl.status === 503 &&
        missingUrl.body.success === false &&
        !missingUrl.body.predicted_category
    );

    const invalidCases = [
        { description: "   ", amount: 12.5, day_of_week: "Monday" },
        { description: "Lunch", amount: 0, day_of_week: "Monday" },
        { description: "Lunch", amount: -4, day_of_week: "Monday" },
        { description: "Lunch", amount: "12.50", day_of_week: "Monday" },
        { description: "Lunch", amount: 12.5, day_of_week: "Funday" },
        { amount: 12.5, day_of_week: "Monday" }
    ];
    const invalidResults = [];
    for (const body of invalidCases) {
        invalidResults.push(await request(server, {
            method: "POST",
            url: "/api/ai/predict-category",
            cookie,
            body
        }));
    }
    check(
        "invalid expense input returns 400",
        invalidResults.every(result => result.status === 400 && result.body.success === false)
    );

    delete process.env.ML_SERVICE_TOKEN;
    const unconfigured = await startFake((req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(validModelPayload("Transportation")));
    });
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${unconfigured.server.address().port}`;
    const missingToken = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        cookie,
        body: {
            description: "PrivateLatteNote",
            amount: 12.5,
            day_of_week: "Monday"
        }
    });
    check(
        "a missing service token is a configuration error and is not sent",
        missingToken.status === 503 &&
        missingToken.body.success === false &&
        missingToken.body.message === "The category service is not configured." &&
        unconfigured.seen.length === 0 &&
        !JSON.stringify(missingToken.body).includes(serviceToken)
    );
    process.env.ML_SERVICE_TOKEN = serviceToken;

    process.env.ML_SERVICE_URL = "http://127.0.0.1:9";
    const unavailable = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        cookie,
        body: {
            description: "PrivateLatteNote",
            amount: 12.5,
            day_of_week: "Monday"
        }
    });
    check(
        "an unreachable Python service returns 503",
        unavailable.status === 503 && unavailable.body.success === false
    );

    const failing = await startFake((req, res) => {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "No trained model is available." }));
    });
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${failing.server.address().port}`;
    const modelDown = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        cookie,
        body: {
            description: "PrivateLatteNote",
            amount: 12.5,
            day_of_week: "monday",
            transaction_id: 99,
            serviceUrl: "http://127.0.0.1:1"
        }
    });
    check(
        "Python 503 is returned as 503 without a prediction",
        modelDown.status === 503 &&
        modelDown.body.success === false &&
        !Object.prototype.hasOwnProperty.call(modelDown.body, "predicted_category")
    );

    const fake = await startFake((req, res, body) => {
        const category = body.description === "Train fare" ? "Transportation" : "Subscriptions";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(validModelPayload(category)));
    });
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${fake.server.address().port}/predict?override=1`;
    const forwarded = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        cookie,
        body: {
            description: "  Train   fare ",
            amount: 18.5,
            day_of_week: "Friday",
            transaction_id: 42,
            category: "Food",
            serviceUrl: "http://example.invalid/steal"
        }
    });
    const forwardedKeys = Object.keys(forwarded.body).sort();
    check(
        "a valid model response is forwarded with its original category",
        forwarded.status === 200 &&
        forwarded.body.success === true &&
        forwarded.body.source === "Finny" &&
        forwarded.body.predicted_category === "Transportation" &&
        forwarded.body.model_name === "tfidf_linear_svc" &&
        forwarded.body.day_of_week === "Friday" &&
        forwarded.body.prediction_score === 0.25 &&
        !Object.prototype.hasOwnProperty.call(forwarded.body, "local_path") &&
        !forwardedKeys.includes("category")
    );
    const seen = fake.seen[0] || { url: "", body: {}, authorization: "" };
    check(
        "only the validated expense fields are sent to Python",
        seen.url === "/predict" &&
        JSON.stringify(seen.body) === JSON.stringify({
            description: "Train fare",
            amount: 18.5,
            day_of_week: "Friday"
        })
    );
    const tokenInForwardedResponse = JSON.stringify(forwarded.body).includes(serviceToken);
    const tokenInPythonBody = JSON.stringify(seen.body).includes(serviceToken);
    const tokenInPythonUrl = String(seen.url).includes(serviceToken);
    check(
        "Node forwards the service token in the request header only",
        seen.authorization === `Bearer ${serviceToken}` &&
        !tokenInForwardedResponse &&
        !tokenInPythonBody &&
        !tokenInPythonUrl
    );

    const wrongModel = await startFake((req, res) => {
        const payload = validModelPayload("Groceries");
        payload.model_name = "tfidf_logistic_regression";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
    });
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${wrongModel.server.address().port}`;
    const rejectedModel = await request(server, {
        method: "POST",
        url: "/api/ai/predict-category",
        cookie,
        body: {
            description: "Market run",
            amount: 20,
            day_of_week: "Tuesday"
        }
    });
    check(
        "a different model type is not forwarded",
        rejectedModel.status === 503 && !rejectedModel.body.predicted_category
    );

    delete process.env.ML_SERVICE_URL;
    const group = await request(server, {
        method: "POST",
        url: "/api/groups",
        cookie,
        body: {
            name: "Proxy circle",
            members: ["Ada", "Kai"],
            ownerMember: "Ada"
        }
    });
    const expense = await request(server, {
        method: "POST",
        url: `/api/groups/${group.body.groupId}/expenses`,
        cookie,
        body: {
            description: "Notebook",
            amount: 8.25,
            payerId: group.body.ownerMemberId
        }
    });
    const stored = db.prepare(`
        SELECT description, amount_cents
        FROM expenses
        WHERE id = ?
    `).get(expense.body.expenseId);
    const personal = await request(server, {
        method: "POST",
        url: "/api/personal-expenses",
        cookie,
        body: {
            description: "Notebook",
            amount: 8.25
        }
    });
    check(
        "expense creation still succeeds when category suggestions are unavailable",
        group.status === 201 &&
        expense.status === 201 &&
        stored &&
        stored.description === "Notebook" &&
        stored.amount_cents === 825 &&
        personal.status === 201
    );

    const logsMentionExpense = errorLogs.some(line =>
        line.includes("PrivateLatteNote") ||
        line.includes("Train fare") ||
        line.includes("Notebook")
    );
    check("expense descriptions are not written to error logs", !logsMentionExpense);
    const logsMentionToken = errorLogs.some(line => line.includes(serviceToken));
    check("the service token is not written to error logs", !logsMentionToken);

    const pythonPort = 8767;
    const python = path.join(__dirname, "..", "..", "ml", ".venv", "Scripts", "python.exe");
    const root = path.join(__dirname, "..", "..");
    const pythonProcess = spawn(python, [
        "-m", "uvicorn", "app.main:app",
        "--app-dir", "ml",
        "--host", "127.0.0.1",
        "--port", String(pythonPort)
    ], {
        cwd: root,
        stdio: "ignore"
    });

    try {
        await waitForPython(pythonPort);
        const direct = await pythonRequest(pythonPort, {
            description: "Coffee at a cafe",
            amount: 12.5,
            day_of_week: "Monday"
        });
        process.env.ML_SERVICE_URL = `http://127.0.0.1:${pythonPort}`;
        const throughNode = await request(server, {
            method: "POST",
            url: "/api/ai/predict-category",
            cookie,
            body: {
                description: "Coffee at a cafe",
                amount: 12.5,
                day_of_week: "Monday"
            }
        });
        check(
            "Node forwards the saved FastAPI model's category",
            direct.status === 200 &&
            throughNode.status === 200 &&
            throughNode.body.predicted_category === direct.body.predicted_category &&
            throughNode.body.model_name === "tfidf_linear_svc" &&
            throughNode.body.prediction_score === direct.body.prediction_score &&
            throughNode.body.uncertain === direct.body.uncertain
        );
        const beforeSuggestions = db.prepare("SELECT COUNT(*) AS count FROM expenses").get().count;
        const canonical = [
            ["Uber ride", 12, "Monday", "Transportation"],
            ["Netflix monthly subscription", 15, "Monday", "Subscriptions"],
            ["Spotify monthly subscription", 10, "Sunday", "Subscriptions"],
            ["Dinner", 12, "Monday", "Food & Dining"],
            ["Dinner at a restaurant", 12, "Monday", "Food & Dining"],
            ["Grocery shopping", 45, "Tuesday", "Groceries"],
            ["Electricity bill", 80, "Wednesday", "Bills & Utilities"],
            ["Hotel booking", 150, "Thursday", "Travel"],
            ["Pharmacy medicine", 20, "Friday", "Health & Fitness"],
            ["Movie tickets", 25, "Saturday", "Entertainment"]
        ];
        const canonicalResults = [];
        for (const [description, amount, day, expected] of canonical) {
            const result = await request(server, {
                method: "POST",
                url: "/api/ai/predict-category",
                cookie,
                body: { description, amount, day_of_week: day }
            });
            canonicalResults.push(
                result.status === 200 &&
                result.body.predicted_category === expected &&
                result.body.uncertain === false &&
                !JSON.stringify(result.body).includes(serviceToken)
            );
        }
        check(
            "natural-language examples keep their expected categories",
            canonicalResults.every(Boolean)
        );
        const uncertain = await request(server, {
            method: "POST",
            url: "/api/ai/predict-category",
            cookie,
            body: {
                description: "qqqq zzz expense note",
                amount: 20,
                day_of_week: "Monday"
            }
        });
        const afterSuggestions = db.prepare("SELECT COUNT(*) AS count FROM expenses").get().count;
        check(
            "an uncertain suggestion is labeled for review and is not saved",
            uncertain.status === 200 &&
            uncertain.body.uncertain === true &&
            typeof uncertain.body.predicted_category === "string" &&
            typeof uncertain.body.review_message === "string" &&
            uncertain.body.review_message.toLowerCase().includes("not saved") &&
            afterSuggestions === beforeSuggestions
        );
    } finally {
        pythonProcess.kill();
        await new Promise(resolve => {
            const killer = spawn("taskkill", ["/PID", String(pythonProcess.pid), "/T", "/F"], {
                stdio: "ignore"
            });
            killer.on("exit", resolve);
        });
        await Promise.all([
            new Promise(resolve => failing.server.close(resolve)),
            new Promise(resolve => fake.server.close(resolve)),
            new Promise(resolve => wrongModel.server.close(resolve)),
            new Promise(resolve => unconfigured.server.close(resolve)),
            new Promise(resolve => server.close(resolve))
        ]);
        console.error = originalError;
        try {
            db.close();
        } catch (error) {
            // The temporary database may already be closed.
        }
        for (const suffix of ["", "-journal", "-wal", "-shm"]) {
            try {
                fs.rmSync(dbPath + suffix, { force: true });
            } catch (error) {
                // Windows can keep the temp file briefly after close.
            }
        }
    }

    const failed = checks.filter(item => !item.ok);
    if (failed.length) {
        console.error(`${failed.length} ML proxy check(s) failed`);
        process.exit(1);
    }
    console.log(`${checks.length} ML proxy checks passed`);
}

main().catch(error => {
    console.error = originalError;
    console.error(error && error.message ? error.message : "ML proxy test failed.");
    process.exit(1);
});
