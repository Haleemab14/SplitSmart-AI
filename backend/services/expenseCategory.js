const EXPENSE_CATEGORIES = [
    "Bills & Utilities",
    "Entertainment",
    "Food & Dining",
    "Groceries",
    "Health & Fitness",
    "Miscellaneous",
    "Shopping",
    "Subscriptions",
    "Transportation",
    "Travel"
];

function readStoredCategory(value) {
    if (value === undefined || value === null) {
        return { ok: true, category: null };
    }

    if (typeof value !== "string") {
        return { ok: false, category: null };
    }

    if (value.trim() === "") {
        return { ok: true, category: null };
    }

    if (EXPENSE_CATEGORIES.includes(value)) {
        return { ok: true, category: value };
    }

    return { ok: false, category: null };
}

module.exports = {
    EXPENSE_CATEGORIES,
    readStoredCategory
};
