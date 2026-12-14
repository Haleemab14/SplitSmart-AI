const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const Database = require("better-sqlite3");

const dbPath = path.join(os.tmpdir(), `splitsmart-category-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "category-persistence-isolated-test-secret";
process.env.NODE_ENV = "test";

const setup = new Database(dbPath);
setup.exec(`
    CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL,
        description TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        currency TEXT DEFAULT 'USD',
        payer_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE expense_shares (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        expense_id INTEGER NOT NULL,
        member_id INTEGER NOT NULL,
        amount_cents INTEGER NOT NULL
    );
    CREATE TABLE personal_expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        description TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        currency TEXT DEFAULT 'USD',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
`);
const legacyUser = setup.prepare(
    "INSERT INTO users (username, password_hash) VALUES (?, ?)"
).run("legacy", "hash");
const legacyGroup = setup.prepare(
    "INSERT INTO groups (owner_id, name) VALUES (?, ?)"
).run(legacyUser.lastInsertRowid, "Legacy");
const legacyMember = setup.prepare(
    "INSERT INTO members (group_id, name) VALUES (?, ?)"
).run(legacyGroup.lastInsertRowid, "Ada");
const legacyExpense = setup.prepare(`
    INSERT INTO expenses (group_id, description, amount_cents, payer_id)
    VALUES (?, ?, ?, ?)
`).run(legacyGroup.lastInsertRowid, "Old dinner", 1000, legacyMember.lastInsertRowid);
setup.prepare(`
    INSERT INTO expense_shares (expense_id, member_id, amount_cents)
    VALUES (?, ?, ?)
`).run(legacyExpense.lastInsertRowid, legacyMember.lastInsertRowid, 1000);
const legacyPersonal = setup.prepare(`
    INSERT INTO personal_expenses (user_id, description, amount_cents)
    VALUES (?, ?, ?)
`).run(legacyUser.lastInsertRowid, "Old book", 500);
setup.close();

const express = require("express");
const cookieParser = require("cookie-parser");
const db = require("../database/db");
const authRoutes = require("../routes/authRoutes");
const groupRoutes = require("../routes/groupRoutes");
const expenseRoutes = require("../routes/expenseRoutes");
const personalExpenseRoutes = require("../routes/personalExpenseRoutes");
const authenticateUser = require("../middleware/authMiddleware");
const review = require("../../frontend/js/categoryReview.js");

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
                resolve({ status: res.statusCode, body: parsed, headers: res.headers });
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

function shareTotal(expenseId) {
    return db.prepare(`
        SELECT COALESCE(SUM(amount_cents), 0) AS total
        FROM expense_shares
        WHERE expense_id = ?
    `).get(expenseId).total;
}

async function main() {
    const expenseColumns = db.prepare("PRAGMA table_info(expenses)").all();
    const personalColumns = db.prepare("PRAGMA table_info(personal_expenses)").all();
    const migratedExpense = db.prepare(`
        SELECT description, amount_cents, category
        FROM expenses
        WHERE id = ?
    `).get(legacyExpense.lastInsertRowid);
    const migratedPersonal = db.prepare(`
        SELECT description, amount_cents, category
        FROM personal_expenses
        WHERE id = ?
    `).get(legacyPersonal.lastInsertRowid);

    check(
        "an existing database gains nullable category columns",
        expenseColumns.some(column => column.name === "category") &&
        personalColumns.some(column => column.name === "category")
    );
    check(
        "existing expenses and balances stay unchanged",
        migratedExpense.description === "Old dinner" &&
        migratedExpense.amount_cents === 1000 &&
        migratedExpense.category === null &&
        shareTotal(legacyExpense.lastInsertRowid) === 1000 &&
        migratedPersonal.description === "Old book" &&
        migratedPersonal.amount_cents === 500 &&
        migratedPersonal.category === null
    );

    const receiptInsert = db.prepare(`
        INSERT INTO expenses (group_id, description, amount_cents, payer_id)
        VALUES (?, ?, ?, ?)
    `).run(legacyGroup.lastInsertRowid, "Receipt lunch", 700, legacyMember.lastInsertRowid);
    const finnyInsert = db.prepare(`
        INSERT INTO expenses (group_id, description, amount_cents, payer_id)
        VALUES (?, ?, ?, ?)
    `).run(legacyGroup.lastInsertRowid, "Finny lunch", 800, legacyMember.lastInsertRowid);
    const receiptRow = db.prepare(
        "SELECT category FROM expenses WHERE id = ?"
    ).get(receiptInsert.lastInsertRowid);
    const finnyRow = db.prepare(
        "SELECT category FROM expenses WHERE id = ?"
    ).get(finnyInsert.lastInsertRowid);
    const stillLegacy = db.prepare(
        "SELECT description, amount_cents, category FROM expenses WHERE id = ?"
    ).get(legacyExpense.lastInsertRowid);
    check(
        "receipt and Finny inserts leave category null",
        receiptRow.category === null &&
        finnyRow.category === null &&
        stillLegacy.description === "Old dinner" &&
        stillLegacy.amount_cents === 1000 &&
        stillLegacy.category === null
    );

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use("/api/auth", authRoutes);
    app.use("/api", authenticateUser);
    app.use("/api/groups", groupRoutes);
    app.use("/api/groups", expenseRoutes);
    app.use("/api/personal-expenses", personalExpenseRoutes);

    const server = await new Promise(resolve => {
        const running = app.listen(0, "127.0.0.1", () => resolve(running));
    });

    try {
        const registered = await request(server, {
            method: "POST",
            url: "/api/auth/register",
            body: { username: "categoryuser", password: "category-user-password" }
        });
        const cookie = authCookie(registered);
        const group = await request(server, {
            method: "POST",
            url: "/api/groups",
            cookie,
            body: {
                name: "Category circle",
                members: ["Ada", "Kai"],
                ownerMember: "Ada"
            }
        });
        const beforeCount = db.prepare(
            "SELECT COUNT(*) AS count FROM expenses WHERE group_id = ?"
        ).get(group.body.groupId).count;

        const withCategory = await request(server, {
            method: "POST",
            url: `/api/groups/${group.body.groupId}/expenses`,
            cookie,
            body: {
                description: "Reviewed note",
                amount: 20,
                payerId: group.body.ownerMemberId,
                category: "Groceries",
                predicted_category: "Shopping"
            }
        });
        const withoutCategory = await request(server, {
            method: "POST",
            url: `/api/groups/${group.body.groupId}/expenses`,
            cookie,
            body: {
                description: "Plain note",
                amount: 12,
                payerId: group.body.ownerMemberId
            }
        });
        const whitespaceCategory = await request(server, {
            method: "POST",
            url: `/api/groups/${group.body.groupId}/expenses`,
            cookie,
            body: {
                description: "Blank category",
                amount: 9,
                payerId: group.body.ownerMemberId,
                category: "   "
            }
        });
        const predictionOnly = await request(server, {
            method: "POST",
            url: `/api/groups/${group.body.groupId}/expenses`,
            cookie,
            body: {
                description: "Confident suggestion",
                amount: 15.99,
                payerId: group.body.ownerMemberId,
                predicted_category: "Subscriptions"
            }
        });
        const invalid = await request(server, {
            method: "POST",
            url: `/api/groups/${group.body.groupId}/expenses`,
            cookie,
            body: {
                description: "Bad category",
                amount: 4,
                payerId: group.body.ownerMemberId,
                category: "Food"
            }
        });
        const afterInvalid = db.prepare(
            "SELECT COUNT(*) AS count FROM expenses WHERE group_id = ?"
        ).get(group.body.groupId).count;
        const listed = await request(server, {
            method: "GET",
            url: `/api/groups/${group.body.groupId}/expenses`,
            cookie
        });
        const saved = listed.body.expenses.find(expense => expense.description === "Reviewed note");
        const plain = listed.body.expenses.find(expense => expense.description === "Plain note");
        const blank = listed.body.expenses.find(expense => expense.description === "Blank category");
        const confident = listed.body.expenses.find(expense => expense.description === "Confident suggestion");

        check(
            "a group save stores a valid manual category",
            withCategory.status === 201 &&
            saved &&
            saved.category === "Groceries" &&
            review.historyCategoryText(saved.category) === "Groceries" &&
            !Object.prototype.hasOwnProperty.call(saved, "predicted_category")
        );
        check(
            "a group save without a category stores null",
            withoutCategory.status === 201 &&
            plain &&
            plain.category === null &&
            review.historyCategoryText(plain.category) === ""
        );
        check(
            "whitespace and a prediction alone do not store a category",
            whitespaceCategory.status === 201 &&
            blank.category === null &&
            predictionOnly.status === 201 &&
            confident.category === null &&
            !Object.prototype.hasOwnProperty.call(confident, "predicted_category")
        );
        check(
            "an invalid group category returns 400 and creates no row",
            invalid.status === 400 &&
            invalid.body.success === false &&
            afterInvalid === beforeCount + 4
        );

        const edited = await request(server, {
            method: "PUT",
            url: `/api/groups/${group.body.groupId}/expenses/${saved.id}`,
            cookie,
            body: {
                description: "Reviewed note updated",
                amount: 22,
                payerId: group.body.ownerMemberId,
                category: "Travel",
                predicted_category: "Shopping"
            }
        });
        const editedRow = db.prepare(`
            SELECT description, amount_cents, category
            FROM expenses
            WHERE id = ?
        `).get(saved.id);
        check(
            "editing a group expense keeps the saved category",
            edited.status === 200 &&
            editedRow.description === "Reviewed note updated" &&
            editedRow.amount_cents === 2200 &&
            editedRow.category === "Groceries" &&
            shareTotal(saved.id) === 2200
        );

        const personalSaved = await request(server, {
            method: "POST",
            url: "/api/personal-expenses",
            cookie,
            body: {
                description: "Reviewed personal note",
                amount: 18,
                category: "Health & Fitness"
            }
        });
        const personalPlain = await request(server, {
            method: "POST",
            url: "/api/personal-expenses",
            cookie,
            body: {
                description: "Plain personal note",
                amount: 6
            }
        });
        const personalInvalid = await request(server, {
            method: "POST",
            url: "/api/personal-expenses",
            cookie,
            body: {
                description: "Bad personal note",
                amount: 6,
                category: "Health"
            }
        });
        const personalPredicted = await request(server, {
            method: "POST",
            url: "/api/personal-expenses",
            cookie,
            body: {
                description: "Predicted personal note",
                amount: 7,
                predicted_category: "Subscriptions"
            }
        });
        const personalList = await request(server, {
            method: "GET",
            url: "/api/personal-expenses",
            cookie
        });
        const personalRows = personalList.body.expenses;
        const personalChosen = personalRows.find(expense => expense.description === "Reviewed personal note");
        const personalEmpty = personalRows.find(expense => expense.description === "Plain personal note");
        const personalGuess = personalRows.find(expense => expense.description === "Predicted personal note");
        check(
            "personal history stores only an explicit category",
            personalSaved.status === 201 &&
            personalPlain.status === 201 &&
            personalPredicted.status === 201 &&
            personalChosen.category === "Health & Fitness" &&
            review.historyCategoryText(personalChosen.category) === "Health & Fitness" &&
            personalEmpty.category === null &&
            review.historyCategoryText(personalEmpty.category) === "" &&
            personalGuess.category === null &&
            !personalRows.some(expense => Object.prototype.hasOwnProperty.call(expense, "predicted_category"))
        );
        check(
            "an invalid personal category returns 400 and creates no row",
            personalInvalid.status === 400 &&
            !personalRows.some(expense => expense.description === "Bad personal note")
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
        console.error(`${failed.length} category persistence check(s) failed`);
        process.exit(1);
    }
    console.log(`${checks.length} category persistence checks passed`);
}

main().catch(error => {
    console.error(error && error.message ? error.message : "Category persistence test failed.");
    process.exit(1);
});
