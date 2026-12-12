const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const dbPath = path.join(os.tmpdir(), `splitsmart-group-fk-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "group-fk-isolated-test-secret-value-32";
process.env.PAYPAL_MODE = "sandbox";
process.env.NODE_ENV = "test";

const express = require("express");
const db = require("../database/db");
const groupRoutes = require("../routes/groupRoutes");

const checks = [];

function check(name, ok) {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
}

function request(app, { method, url, body, user }) {
    return new Promise((resolve, reject) => {
        const server = app.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            const payload = body === undefined ? null : JSON.stringify(body);
            const req = http.request({
                hostname: "127.0.0.1",
                port,
                path: url,
                method,
                headers: payload ? {
                    "content-type": "application/json",
                    "content-length": Buffer.byteLength(payload),
                    "x-test-user": String(user.id)
                } : {
                    "x-test-user": String(user.id)
                }
            }, res => {
                const chunks = [];
                res.on("data", chunk => chunks.push(chunk));
                res.on("end", () => {
                    server.close();
                    const text = Buffer.concat(chunks).toString("utf8");
                    let parsed = {};
                    try {
                        parsed = text ? JSON.parse(text) : {};
                    } catch (error) {
                        parsed = { parseError: true, text };
                    }
                    resolve({ status: res.statusCode, body: parsed, text });
                });
            });
            req.on("error", error => {
                server.close();
                reject(error);
            });
            req.end(payload || undefined);
        });
    });
}

const app = express();
app.use(express.json());
app.use((req, res, next) => {
    req.user = { id: Number(req.get("x-test-user")) };
    next();
});
app.use("/api/groups", groupRoutes);

function count(table) {
    return db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
}

async function main() {
    const groupForeignKeys = db.prepare("PRAGMA foreign_key_list(groups)").all();
    const ownerKey = groupForeignKeys.find(item => item.from === "owner_id");
    check(
        "groups.owner_id references users.id",
        ownerKey && ownerKey.table === "users" && ownerKey.to === "id"
    );

    let foreignKeyError = null;
    try {
        db.prepare(`
            INSERT INTO groups (name, owner_id)
            VALUES (?, ?)
        `).run("Missing owner", 999999);
    } catch (error) {
        foreignKeyError = error;
    }
    check(
        "inserting a group for a missing user violates the owner foreign key",
        foreignKeyError &&
        foreignKeyError.code === "SQLITE_CONSTRAINT_FOREIGNKEY" &&
        count("groups") === 0
    );

    const missingAccount = await request(app, {
        method: "POST",
        url: "/api/groups",
        user: { id: 999999 },
        body: {
            name: "Trip",
            members: ["Ada", "Bea"],
            ownerMember: "Ada"
        }
    });
    check(
        "a missing account gets a safe response and no group row",
        missingAccount.status === 401 &&
        missingAccount.body.success === false &&
        missingAccount.body.message === "Your account is not available. Log in again before creating a group." &&
        !missingAccount.text.includes("FOREIGN KEY") &&
        !missingAccount.text.includes("999999") &&
        count("groups") === 0
    );

    const ada = db.prepare(`
        INSERT INTO users (username, password_hash, session_stamp)
        VALUES (?, ?, ?)
    `).run("ada_fk", "not-a-password", "stamp-ada");
    const bea = db.prepare(`
        INSERT INTO users (username, password_hash, session_stamp)
        VALUES (?, ?, ?)
    `).run("bea_fk", "not-a-password", "stamp-bea");
    const adaId = Number(ada.lastInsertRowid);
    const beaId = Number(bea.lastInsertRowid);

    const invalidOwner = await request(app, {
        method: "POST",
        url: "/api/groups",
        user: { id: adaId },
        body: {
            name: "Trip",
            members: ["Ada", "Bea"],
            ownerMember: "Cal"
        }
    });
    check(
        "an owner name that is not in the member list is rejected",
        invalidOwner.status === 400 &&
        invalidOwner.body.message === "Choose which listed member is you. Similar names are not linked automatically." &&
        count("groups") === 0 &&
        count("members") === 0
    );

    const created = await request(app, {
        method: "POST",
        url: "/api/groups",
        user: { id: adaId },
        body: {
            name: "Trip",
            members: ["Ada", "Bea"],
            ownerMember: "Ada"
        }
    });
    const group = db.prepare(`
        SELECT id, name, owner_id
        FROM groups
        WHERE id = ?
    `).get(created.body.groupId);
    const members = db.prepare(`
        SELECT name
        FROM members
        WHERE group_id = ?
        ORDER BY name COLLATE NOCASE
    `).all(created.body.groupId);
    const identity = db.prepare(`
        SELECT user_id, member_id
        FROM group_member_identity
        WHERE group_id = ?
    `).get(created.body.groupId);
    const linkedMember = db.prepare(`
        SELECT name
        FROM members
        WHERE id = ?
    `).get(identity && identity.member_id);

    check(
        "a real account can create a group linked to the chosen member",
        created.status === 201 &&
        group &&
        group.owner_id === adaId &&
        group.name === "Trip" &&
        members.map(member => member.name).join(",") === "Ada,Bea" &&
        identity &&
        identity.user_id === adaId &&
        linkedMember &&
        linkedMember.name === "Ada"
    );

    const beaRow = db.prepare(`
        SELECT username, session_stamp
        FROM users
        WHERE id = ?
    `).get(beaId);
    check(
        "creating Ada's group leaves the other account unchanged",
        beaRow &&
        beaRow.username === "bea_fk" &&
        beaRow.session_stamp === "stamp-bea" &&
        count("groups") === 1
    );

    const failed = checks.filter(item => !item.ok);
    console.log(`${checks.length - failed.length}/${checks.length} passed`);
    if (failed.length) process.exitCode = 1;
}

main().catch(error => {
    console.error(`ERROR ${error.message}`);
    process.exitCode = 1;
}).finally(() => {
    try {
        db.close();
    } catch (error) {
        // The temporary database is removed next.
    }
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
        fs.rmSync(dbPath + suffix, { force: true });
    }
});
