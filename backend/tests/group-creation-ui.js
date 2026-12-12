const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const dbPath = path.join(os.tmpdir(), `splitsmart-group-ui-${process.pid}.db`);
for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(dbPath + suffix, { force: true });
}

process.env.DATABASE_PATH = dbPath;
process.env.JWT_SECRET = "group-ui-isolated-test-secret-value-32";
process.env.PAYPAL_MODE = "sandbox";
process.env.NODE_ENV = "test";

const express = require("express");
const db = require("../database/db");
const groupRoutes = require("../routes/groupRoutes");
const { buildGroupCreateRequest } = require("../../frontend/js/group-create");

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
            const headers = {
                "x-test-user": String(user.id)
            };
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

async function main() {
    const missingIdentity = buildGroupCreateRequest({
        name: "Weekend",
        membersText: "Ada, Bea",
        ownerMember: ""
    });
    check(
        "the form refuses to send a group when no member identity is selected",
        missingIdentity.ok === false &&
        missingIdentity.body === undefined &&
        missingIdentity.message === "Choose which listed member is you. Similar names are not linked automatically."
    );

    const similarName = buildGroupCreateRequest({
        name: "Weekend",
        membersText: "Ada, Adam",
        ownerMember: "Ad"
    });
    check(
        "a similar name is not accepted as the member identity",
        similarName.ok === false &&
        similarName.body === undefined
    );

    const payload = buildGroupCreateRequest({
        name: "  Weekend  ",
        membersText: " Ada ,  Bea ",
        ownerMember: "Ada"
    });
    check(
        "the form payload uses name, members, and ownerMember",
        payload.ok === true &&
        JSON.stringify(payload.body) === JSON.stringify({
            name: "Weekend",
            members: ["Ada", "Bea"],
            ownerMember: "Ada"
        })
    );

    const ada = db.prepare(`
        INSERT INTO users (username, password_hash, session_stamp)
        VALUES (?, ?, ?)
    `).run("ada_ui", "not-a-password", "stamp-ada-ui");
    const adaId = Number(ada.lastInsertRowid);

    const omitted = await request(app, {
        method: "POST",
        url: "/api/groups",
        user: { id: adaId },
        body: {
            name: payload.body.name,
            members: payload.body.members
        }
    });
    check(
        "omitting ownerMember is rejected and creates nothing",
        omitted.status === 400 &&
        omitted.body.success === false &&
        omitted.body.message === "Choose which listed member is you. Similar names are not linked automatically." &&
        db.prepare("SELECT COUNT(*) AS count FROM groups").get().count === 0
    );

    const created = await request(app, {
        method: "POST",
        url: "/api/groups",
        user: { id: adaId },
        body: payload.body
    });
    const group = db.prepare(`
        SELECT id, name, owner_id
        FROM groups
        WHERE id = ?
    `).get(created.body.groupId);
    const members = db.prepare(`
        SELECT id, name
        FROM members
        WHERE group_id = ?
        ORDER BY name COLLATE NOCASE
    `).all(created.body.groupId);
    const identity = db.prepare(`
        SELECT user_id, member_id
        FROM group_member_identity
        WHERE group_id = ?
    `).get(created.body.groupId);
    const linked = members.find(member => member.id === (identity && identity.member_id));

    check(
        "the form payload creates the group, members, and account link",
        created.status === 201 &&
        created.body.success === true &&
        group &&
        group.name === "Weekend" &&
        group.owner_id === adaId &&
        members.map(member => member.name).join(",") === "Ada,Bea" &&
        identity &&
        identity.user_id === adaId &&
        linked &&
        linked.name === "Ada"
    );

    const listed = await request(app, {
        method: "GET",
        url: "/api/groups",
        user: { id: adaId }
    });
    const listedGroup = (listed.body.groups || []).find(item => item.id === created.body.groupId);
    check(
        "the created group is returned for the dashboard refresh",
        listed.status === 200 &&
        listedGroup &&
        listedGroup.name === "Weekend" &&
        listedGroup.my_member_name === "Ada" &&
        listedGroup.members.map(member => member.name).join(",") === "Ada,Bea"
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
