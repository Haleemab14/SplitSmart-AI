
const express = require("express");
const db = require("../database/db");
require("./memberIdentityRoutes");
const router = express.Router();

function memberKey(name) {
    return String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function cleanMemberName(name) {
    return String(name || "").trim().replace(/\s+/g, " ");
}
function userOwnsGroup(groupId, userId) {
    return Boolean(
        db.prepare(`
            SELECT id
            FROM groups
            WHERE id = ? AND owner_id = ?
        `).get(groupId, userId)
    );
}
// ==========================================
// GET GROUPS BELONGING TO CURRENT USER
// ==========================================

router.get("/", (req, res) => {
    try {
        const owned = db.prepare(`
            SELECT g.*, i.member_id AS my_member_id, m.name AS my_member_name
            FROM groups g
            LEFT JOIN group_member_identity i
                ON i.group_id = g.id AND i.user_id = ?
            LEFT JOIN members m ON m.id = i.member_id
            WHERE g.owner_id = ?
            ORDER BY g.id DESC
        `).all(req.user.id, req.user.id);

        const joined = db.prepare(`
            SELECT g.*, i.member_id AS my_member_id, m.name AS my_member_name
            FROM groups g
            JOIN group_member_identity i
                ON i.group_id = g.id AND i.user_id = ?
            JOIN members m ON m.id = i.member_id
            WHERE g.owner_id != ?
            ORDER BY g.id DESC
        `).all(req.user.id, req.user.id);

        const getMembers = db.prepare(`
            SELECT id, name, is_active
            FROM members
            WHERE group_id = ?
            ORDER BY name COLLATE NOCASE
        `);

        const result = [
            ...owned.map(group => ({ ...group, role: "owner" })),
            ...joined.map(group => ({ ...group, role: "member" }))
        ].map(group => ({
            ...group,
            members: getMembers.all(group.id)
        }));

        res.json({
            success: true,
            groups: result
        });

    } catch (error) {
        console.error("Load groups error:", error);

        res.status(500).json({
            success: false,
            message: "Could not load groups."
        });
    }
});

// ==========================================
// CREATE GROUP
// ==========================================

router.post("/", (req, res) => {
    const { name, members } = req.body;
    const cleanedMembers = Array.isArray(members)
        ? members.map(cleanMemberName)
        : [];
    const ownerMember = cleanMemberName(req.body.ownerMember);

    if (
        typeof name !== "string" ||
        !name.trim() ||
        name.trim().length > 100 ||
        cleanedMembers.length < 1 ||
        cleanedMembers.length > 20 ||
        !cleanedMembers.every(member =>
            member.length > 0 &&
            member.length <= 60
        )
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a group name and valid member names."
        });
    }

    const keys = cleanedMembers.map(memberKey);
    if (keys.some((key, index) => keys.indexOf(key) !== index)) {
        return res.status(400).json({
            success: false,
            message: "Each member needs a distinct name so your account can be linked to one member. Similar names are not matched automatically."
        });
    }

    const ownerMatches = cleanedMembers.filter(member => memberKey(member) === memberKey(ownerMember));

    if (ownerMatches.length !== 1) {
        return res.status(400).json({
            success: false,
            message: "Choose which listed member is you. Similar names are not linked automatically."
        });
    }

    const chosenName = ownerMatches[0];

    const account = db.prepare(`
        SELECT id
        FROM users
        WHERE id = ?
    `).get(req.user && req.user.id);

    if (!account) {
        return res.status(401).json({
            success: false,
            message: "Your account is not available. Log in again before creating a group."
        });
    }

    try {
        const createGroup = db.transaction(() => {
            const group = db.prepare(`
                INSERT INTO groups (name, owner_id)
                VALUES (?, ?)
            `).run(name.trim(), account.id);

            const groupId = Number(group.lastInsertRowid);

            const addMember = db.prepare(`
                INSERT INTO members (group_id, name)
                VALUES (?, ?)
            `);

            let ownerMemberId = null;

            cleanedMembers.forEach(member => {
                const inserted = addMember.run(groupId, member);
                if (member === chosenName) {
                    ownerMemberId = Number(inserted.lastInsertRowid);
                }
            });

            const existingLink = db.prepare(`
                SELECT id
                FROM group_member_identity
                WHERE group_id = ?
                  AND (user_id = ? OR member_id = ?)
            `).get(groupId, account.id, ownerMemberId);

            if (existingLink || !ownerMemberId) {
                throw new Error("DUPLICATE_IDENTITY");
            }

            db.prepare(`
                INSERT INTO group_member_identity (group_id, user_id, member_id)
                VALUES (?, ?, ?)
            `).run(groupId, account.id, ownerMemberId);

            return { groupId, ownerMemberId };
        });

        const created = createGroup();

        res.status(201).json({
            success: true,
            message: "Group created successfully!",
            groupId: created.groupId,
            ownerMemberId: created.ownerMemberId
        });

    } catch (error) {
        console.error("Create group error:", error);

        if (error.message === "DUPLICATE_IDENTITY" || error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                success: false,
                message: "That member is already linked to an account."
            });
        }

        if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
            return res.status(400).json({
                success: false,
                message: "The group could not be saved because an account or member reference was invalid."
            });
        }

        res.status(500).json({
            success: false,
            message: "Could not create group."
        });
    }
});

module.exports = router;
