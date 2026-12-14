const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const dbPath = path.join(os.tmpdir(), `splitsmart-personal-save-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "personal-save-isolated-test-secret";
process.env.NODE_ENV = "test";

const express = require("express");
const cookieParser = require("cookie-parser");
const db = require("../database/db");
const authRoutes = require("../routes/authRoutes");
const personalExpenseRoutes = require("../routes/personalExpenseRoutes");
const authenticateUser = require("../middleware/authMiddleware");

const checks = [];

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

function countExpenses(userId) {
    return db.prepare(`
        SELECT COUNT(*) AS count
        FROM personal_expenses
        WHERE user_id = ?
    `).get(userId).count;
}

async function main() {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use("/api/auth", authRoutes);
    app.use("/api", authenticateUser);
    app.use("/api/personal-expenses", personalExpenseRoutes);

    const server = await new Promise(resolve => {
        const running = app.listen(0, "127.0.0.1", () => resolve(running));
    });

    try {
        const registered = await request(server, {
            method: "POST",
            url: "/api/auth/register",
            body: {
                username: "personalsave",
                password: "personal-save-password"
            }
        });
        const cookie = authCookie(registered);
        const userId = db.prepare(`
            SELECT id FROM users WHERE username = ?
        `).get("personalsave").id;

        const saved = await request(server, {
            method: "POST",
            url: "/api/personal-expenses",
            cookie,
            body: {
                description: "Cafe notebook",
                amount: 8.25,
                category: "Bills & Utilities",
                predicted_category: "Bills & Utilities"
            }
        });
        const listed = await request(server, {
            method: "GET",
            url: "/api/personal-expenses",
            cookie
        });
        const stored = db.prepare(`
            SELECT description, amount_cents, category
            FROM personal_expenses
            WHERE user_id = ?
        `).all(userId);

        check(
            "a saved personal expense is returned by the history request",
            saved.status === 201 &&
            listed.status === 200 &&
            listed.body.success === true &&
            listed.body.expenses.length === 1 &&
            listed.body.expenses[0].description === "Cafe notebook" &&
            listed.body.expenses[0].amount_cents === 825 &&
            listed.body.expenses[0].category === "Bills & Utilities" &&
            stored.length === 1 &&
            stored[0].category === "Bills & Utilities"
        );
        check(
            "a predicted category is not stored in place of the chosen category",
            !Object.prototype.hasOwnProperty.call(listed.body.expenses[0], "predicted_category")
        );

        const rejected = await request(server, {
            method: "POST",
            url: "/api/personal-expenses",
            cookie,
            body: {
                description: "Cafe notebook",
                amount: 0
            }
        });
        check(
            "a failed save does not add another expense",
            rejected.status === 400 &&
            rejected.body.success === false &&
            countExpenses(userId) === 1
        );
    } finally {
        await new Promise(resolve => server.close(resolve));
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
        console.error(`${failed.length} personal expense save check(s) failed`);
        process.exit(1);
    }
    console.log(`${checks.length} personal expense save checks passed`);
}

main().catch(error => {
    console.error(error && error.message ? error.message : "Personal expense save test failed.");
    process.exit(1);
});
